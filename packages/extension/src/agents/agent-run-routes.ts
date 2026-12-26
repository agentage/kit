import express, { type Request, type RequestHandler, type Router } from 'express';
import { ok } from '../envelope/envelope.js';
import { parse } from '../envelope/parse.js';
import { BODY_LIMIT } from '../server/app.js';
import { refuse } from './agent-refusal.js';
import {
  AgentParamsSchema,
  type AgentRef,
  AnswerSchema,
  EventsHeadersSchema,
  ExtensionParamsSchema,
  HostRunsSchema,
  PageSchema,
  RunParamsSchema,
} from './agent-run.schema.js';
import { detailOf, pageOf, readsIn, recordFor } from './agent-run-rows.js';
import { type AgentsPort, type RunsOfRequest } from './agent-routes.types.js';
import { streamRun } from './agent-stream.js';

// Every run that the caller may read, newest first.
export const hostRunsRoute = (router: Router, runs: RunsOfRequest): void => {
  router.get('/agent/_runs', async (req, res) => {
    const { rows, meta } = await pageOf(runs.readsOf(req), parse(HostRunsSchema, req.query));
    res.json(ok(rows, meta));
  });
};

// The same list for the agents of one extension: a cloud host merges the lists of its extensions.
export const extensionRunsRoute = (router: Router, runs: RunsOfRequest): void => {
  router.get('/agent/:id/_runs', async (req, res) => {
    const { id } = parse(ExtensionParamsSchema, req.params);
    const reads = readsIn(runs.readsOf(req), id);
    const { rows, meta } = await pageOf(reads, parse(HostRunsSchema, req.query));
    res.json(ok(rows, meta));
  });
};

const listOf =
  (agents: AgentsPort, runs: RunsOfRequest): RequestHandler =>
  async (req, res) => {
    const { params, query } = req;
    const ref = parse(AgentParamsSchema, params);
    const page = parse(PageSchema, query);
    await agents.find(ref);
    const agent = [`${ref.id}/${ref.name}`];
    const { rows, meta } = await pageOf(runs.readsOf(req), { ...page, agent });
    res.json(ok(rows, meta));
  };

// The file as it is now; a run stays readable when its agent is gone.
const citesNow = (agents: AgentsPort, ref: AgentRef): Promise<boolean> =>
  agents.find(ref).then(
    ({ cite }) => cite ?? false,
    () => false
  );

// The reads and the two controls of one run.
export const runRoutes = (router: Router, agents: AgentsPort, runs: RunsOfRequest): void => {
  const at = '/agent/:id/:name/runs';
  // Each path of one run starts here, so a run of another caller is not found.
  const recordOf = async (req: Request, reads = runs.readsOf(req)) =>
    recordFor(reads, parse(RunParamsSchema, req.params));
  const statusOf = async (req: Request) => {
    const { run: id, status } = await recordOf(req);
    return ok({ id, status });
  };
  router.get(at, listOf(agents, runs));
  router.get(`${at}/:run`, async (req, res) => {
    const reads = runs.readsOf(req);
    const record = await recordOf(req, reads);
    const cite = await citesNow(agents, parse(AgentParamsSchema, req.params));
    res.json(ok(detailOf(reads.notes, record, cite)));
  });
  router.get(`${at}/:run/events`, async (req, res) => {
    const { 'last-event-id': after } = parse(EventsHeadersSchema, req.headers);
    const reads = runs.readsOf(req);
    const { run } = await recordOf(req, reads);
    await streamRun({ runner: runs.runner, store: reads.store }, run, res, after);
  });
  router.post(`${at}/:run/input`, express.json({ limit: BODY_LIMIT }), async (req, res) => {
    const { request, value } = parse(AnswerSchema, req.body);
    const handle = runs.runner.handle((await recordOf(req)).run);
    if (!handle) throw refuse('REQUEST_NOT_OPEN', 'the run has ended');
    await handle.answer(request, value);
    res.json(await statusOf(req));
  });
  // A run that has ended keeps its status: a second cancel is no error.
  router.post(`${at}/:run/cancel`, async (req, res) => {
    await runs.runner.handle((await recordOf(req)).run)?.cancel();
    res.json(await statusOf(req));
  });
};
