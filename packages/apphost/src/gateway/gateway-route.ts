import { Readable } from 'node:stream';
import { type ReadableStream } from 'node:stream/web';
import { type Request as HostRequest, type RequestHandler } from 'express';
import { AGCID_HEADER } from '@agentage/extension/contracts';
import {
  createGatewayHandler,
  type Log,
  MCP_PATH,
  sendWebAnswer,
} from '@agentage/extension/internal';
import { type CloudDiscovery } from '../cloud-discovery.js';
import { type CloudInstallation } from '../cloud-installation.js';
import { OPEN, ROOT_RESOURCE } from '../cloud-records.js';
import { type Remote } from '../cloud-remote.js';
import { type CloudSession } from '../cloud-session.js';
import { bareHeaders, CORS } from '../cloud-swap.js';
import { readDocument } from '../document-read.js';
import { PROGRAM_VERSION } from '../program-version.js';
import { partRoute } from '../route-of.js';
import { callerOf } from './caller.js';
import { createCallerViews } from './caller-view.js';
import { type GatewayDeps, gatewayCalls } from './gateway-calls.js';
import { instructionsFor } from './gateway-instructions.js';
import { GATEWAY_LIMITS } from './limits.js';
import { createPartClient, partTargetAt } from './part-client.js';
import { createKeptAnswers, createSourceLists } from './source-lists.js';

const INFO = { name: 'agentage', version: PROGRAM_VERSION };

// The key `gateway` of an installation, and the ids that a view may open.
export interface Gateway {
  sources: readonly string[];
  view?: string | undefined;
  known: ReadonlySet<string>;
}

export interface GatewayRouteOptions {
  own: string;
  gateway: Gateway;
  // The rows on core: a source of these ids is called there, with the same token swap.
  remote?: Remote | undefined;
  discovery: Pick<CloudDiscovery, 'current'>;
  session: Pick<CloudSession, 'forward'>;
  log: Log;
}

export const gatewayOf = (installation: CloudInstallation): Gateway | undefined => {
  const { gateway, extensions, remotes = [] } = installation;
  if (!gateway?.enabled) return undefined;
  const { sources, view } = gateway;
  return { sources, view, known: new Set([...extensions, ...remotes].map(({ id }) => id)) };
};

// auth gives an OAuth client these, by name only: its metadata does not list the first two.
const GATEWAY_VIEW = 'mcps';
const GATEWAY_SCOPES = [`${GATEWAY_VIEW}:read`, `${GATEWAY_VIEW}:write`, 'offline_access'];

// The document a 401 of /mcp names. That 401 names no scope, so a client asks the ones here.
// Only with the mcps view: its sign-in service knows the id, and another one would refuse the scopes.
export const gatewayDocument = (
  own: string,
  issuer: string | null,
  { view }: Pick<Gateway, 'view'>
): RequestHandler => {
  const { origin } = new URL(own);
  const document = {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [issuer],
    ...(view === GATEWAY_VIEW && { scopes_supported: GATEWAY_SCOPES }),
    bearer_methods_supported: ['header'],
  };
  return (req, res, next) => {
    if (req.method !== 'GET' || req.path !== `${ROOT_RESOURCE}${MCP_PATH}`) return next();
    res.set(OPEN).json(document);
  };
};

// Without the credential: nothing behind the handler can pass it on.
const webRequestOf = (req: HostRequest, signal: AbortSignal): Request => {
  const sent = Object.entries(bareHeaders(req.headers));
  const headers = sent.filter((h): h is [string, string] => typeof h[1] === 'string');
  // Request throws for TRACE: any other method is a 405, as GET is.
  const method = ['POST', 'OPTIONS'].includes(req.method) ? req.method : 'GET';
  const init = { method, headers, signal };
  const url = `http://host${MCP_PATH}`;
  if (req.method !== 'POST') return new Request(url, init);
  const body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
  return new Request(url, { ...init, body, duplex: 'half' } as RequestInit);
};

// What every request shares (the kept lists and views), then the part of one request.
const depsOf = ({ gateway, remote, discovery, log }: GatewayRouteOptions) => {
  const { sources, view: id, known } = gateway;
  const lists = createSourceLists();
  const texts = createKeptAnswers<string>();
  const views = createCallerViews();
  const upstreamOf = (part: 'api' | 'mcp', of: string) =>
    partRoute(discovery.current().routes, of, part, 'public')?.upstream;
  const targetOf = (source: string) => {
    const upstream = remote?.ids.has(source) ? remote.core : upstreamOf('mcp', source);
    return upstream === undefined ? undefined : partTargetAt(source, upstream);
  };
  const viewSourceOf = (id: string, agcid?: string) => {
    const ask = async (token: string) => {
      const upstream = upstreamOf('api', id);
      if (upstream === undefined) return undefined;
      const headers = { authorization: `Bearer ${token}`, ...(agcid && { [AGCID_HEADER]: agcid }) };
      return readDocument(upstream, GATEWAY_LIMITS.viewMs, headers, `/api/${id}/gateway/view`);
    };
    return { id, known, views, ask };
  };
  return (agcid?: string): GatewayDeps => {
    const view = id === undefined ? undefined : viewSourceOf(id, agcid);
    const client = createPartClient({ agcid });
    return { log, sources, view, targetOf, lists, texts, client };
  };
};

// ANY /mcp, the exact path: the tools of every source of the installation as one MCP server.
export const gatewayRoute = (o: GatewayRouteOptions): RequestHandler => {
  const { origin } = new URL(o.own);
  const depsFor = depsOf(o);
  return async (req, res, next) => {
    if (req.path !== MCP_PATH) return next();
    res.locals['route'] = MCP_PATH;
    // Also for a refusal before the handler: a browser client reads each one.
    res.set({ ...CORS, 'Cache-Control': 'no-store' });
    const gone = new AbortController();
    res.on('close', () => void (res.writableFinished || gone.abort()));
    const caller = callerOf(o.session, origin, req);
    // One source is enough: auth checks the credential first, then what it opens.
    if (req.method === 'POST') await caller.tokenOf(o.gateway.sources[0] ?? '');
    const deps = depsFor(res.locals['agcid'] as string | undefined);
    const handler = createGatewayHandler({
      info: INFO,
      log: o.log,
      instructions: () => instructionsFor(deps, caller),
      ...gatewayCalls(deps, caller),
    });
    const answer = await handler(webRequestOf(req, gone.signal));
    // A refused body is not read to its end, so the connection cannot take another request.
    if (!req.complete) res.set('Connection', 'close');
    await sendWebAnswer(answer, res, true);
  };
};
