import { type Request, type RequestHandler } from 'express';
import { AGCID_HEADER } from '@agentage/extension/contracts';
import { fail, HostRunsSchema, ok, parse, refuse } from '@agentage/extension/internal';
import { z } from 'zod';
import {
  mergePages,
  pageSchemaOf,
  type Places,
  placesOf,
  type SourcePage,
} from './agent-run-merge.js';
import { type Toll } from './auth-exchange.js';
import { tokenCookie } from './cloud-credentials.js';
import { type CloudDiscovery, type Combined } from './cloud-discovery.js';
import { apiHeaders } from './cloud-parts.js';
import { type CloudSession } from './cloud-session.js';
import { bearerAt, refusedWith } from './cloud-swap.js';
import { partRoute, type Route } from './route-of.js';

export const RUNS_MS = 2_000;

// A cursor has one place for each extension, so it is longer than the cursor of one.
const QuerySchema = HostRunsSchema.extend({ cursor: z.string().min(1).max(8192).optional() });

// failed: named in the answer; refused: thrown when every extension refuses the caller.
type Outcome = SourcePage | { id: string; failed?: true; refused?: unknown };

interface Asker {
  req: Request;
  session: CloudSession;
  own: string;
  agcid: unknown;
  places: Places;
  // Shared, so one list costs one hit of the address limit.
  toll: Toll;
}

const isForbidden = (err: unknown): boolean => (err as { code?: unknown }).code === 'FORBIDDEN';

const urlOf = ({ req, places }: Asker, { id, upstream }: Route): URL => {
  const url = new URL(`/agent/${id}/_runs`, upstream);
  url.search = new URL(req.originalUrl, upstream).search;
  url.searchParams.delete('cursor');
  if (places[id]) url.searchParams.set('cursor', places[id]);
  return url;
};

const readRuns = async (asker: Asker, route: Route, authorization: string): Promise<Outcome> => {
  const { id } = route;
  const { agcid, own, places } = asker;
  const headers = { authorization, ...(typeof agcid === 'string' && { [AGCID_HEADER]: agcid }) };
  const init = { headers, redirect: 'manual', signal: AbortSignal.timeout(RUNS_MS) } as const;
  const res = await fetch(urlOf(asker, route), init).catch(() => undefined);
  const body: unknown = await res?.json().catch(() => undefined);
  if (res?.status === 401) return { id, failed: true, refused: refusedWith(bearerAt(own, '')) };
  if (res?.status === 403) throw fail('FORBIDDEN', `Needs ${id}:read`);
  if (res?.status === 400 && places[id]) throw refuse('VALIDATION_ERROR', 'Invalid cursor');
  const page = res?.ok ? pageSchemaOf(id).safeParse(body).data : undefined;
  return page ? { id, ...page } : { id, failed: true };
};

// Each extension gets its own token of the caller, as on /agent/{id}; only a 403 is about one of them.
const askOne = async (asker: Asker, route: Route): Promise<Outcome> => {
  const { id } = route;
  try {
    const { authorization } = await apiHeaders(asker.session, asker.req, id, asker.toll);
    // With the exchange off, no token means signed out or no access to this extension.
    if (!authorization) return { id, refused: refusedWith(bearerAt(asker.own, '')) };
    return await readRuns(asker, route, authorization);
  } catch (err) {
    if (isForbidden(err)) return { id, refused: err };
    throw err;
  }
};

const sourcesOf = ({ document, routes }: Combined): Route[] =>
  document.extensions.flatMap(({ id, agents }) => {
    const route = agents && partRoute(routes, id, 'api', 'public');
    return route ? [route] : [];
  });

const answerOf = (outcomes: Outcome[], limit: number, places: Places) => {
  const pages = outcomes.filter((outcome) => 'data' in outcome);
  const failed = outcomes.flatMap((outcome) => ('failed' in outcome ? [outcome.id] : []));
  const refusals = outcomes.flatMap((outcome) => ('refused' in outcome ? [outcome.refused] : []));
  if (refusals.length > 0 && refusals.length === outcomes.length)
    throw refusals.find((err) => !isForbidden(err)) ?? refusals[0];
  const { rows, meta } = mergePages(pages, limit, places);
  return ok(rows, { ...meta, ...(failed.length > 0 && { failed }) });
};

const askerOf = (req: Request, session: CloudSession, own: string, agcid: unknown) => {
  if (!req.headers.authorization && !tokenCookie(req.headers.cookie))
    throw refusedWith(bearerAt(own, ''), 'Missing token');
  const { limit, cursor } = parse(QuerySchema, req.query);
  const places = cursor === undefined ? {} : placesOf(cursor);
  if (!places) throw refuse('VALIDATION_ERROR', 'Invalid cursor');
  return { asker: { req, session, own, agcid, places, toll: {} }, limit };
};

// GET /agent/_runs: the runs of the caller in every extension of the host that serves agents.
export const agentRunsRoute =
  (discovery: CloudDiscovery, session: CloudSession, own: string): RequestHandler =>
  async (req, res) => {
    const { asker, limit } = askerOf(req, session, own, res.locals['agcid']);
    const sources = sourcesOf(discovery.current());
    const outcomes = await Promise.all(sources.map((route) => askOne(asker, route)));
    res.set('Cache-Control', 'no-store').json(answerOf(outcomes, limit, asker.places));
  };
