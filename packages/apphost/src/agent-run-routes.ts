import express, { type Request, type RequestHandler, type Router } from 'express';
import { BODY_LIMIT, ok, parse } from '@agentage/extension/internal';
import { findAgentFile } from './agent-lookup.js';
import { refuse } from './agent-refusal.js';
import {
  AgentParamsSchema,
  type AgentRef,
  AnswerSchema,
  EventsHeadersSchema,
  HostRunsSchema,
  PageSchema,
  RunParamsSchema,
} from './agent-run.schema.js';
import { detailOf, pageOf, recordFor } from './agent-run-rows.js';
import { type AgentRuns } from './agent-runs.js';
import { appOf } from './app-header.js';
import { streamRun } from './agent-stream.js';
import { type Entries } from './entries.js';

// Every run of the host, newest first; the page of an app gets the runs of its own agents only.
export const hostRunsRoute = (router: Router, runs: AgentRuns): void => {
  router.get('/agent/_runs', async (req, res) => {
    const { rows, meta } = await pageOf(runs, parse(HostRunsSchema, req.query), appOf(req));
    res.json(ok(rows, meta));
  });
};

const listOf =
  (entries: Entries, runs: AgentRuns): RequestHandler =>
  async ({ params, query }, res) => {
    const ref = parse(AgentParamsSchema, params);
    const page = parse(PageSchema, query);
    await findAgentFile(entries, ref);
    const { rows, meta } = await pageOf(runs, { ...page, agent: [`${ref.id}/${ref.name}`] });
    res.json(ok(rows, meta));
  };

// The file as it is now; a run stays readable when its agent is gone.
const citesNow = (entries: Entries, ref: AgentRef): Promise<boolean> =>
  findAgentFile(entries, ref).then(
    ({ found }) => found.agent?.cite ?? false,
    () => false
  );

// The reads and the two controls of one run.
export const runRoutes = (router: Router, entries: Entries, runs: AgentRuns): void => {
  const at = '/agent/:id/:name/runs';
  const recordOf = ({ params }: Request) => recordFor(runs, parse(RunParamsSchema, params));
  const statusOf = async (req: Request) => {
    const { run: id, status } = await recordOf(req);
    return ok({ id, status });
  };
  router.get(at, listOf(entries, runs));
  router.get(`${at}/:run`, async (req, res) => {
    const record = await recordOf(req);
    const cite = await citesNow(entries, parse(AgentParamsSchema, req.params));
    res.json(ok(detailOf(runs.notes, record, cite)));
  });
  router.get(`${at}/:run/events`, async (req, res) => {
    const { 'last-event-id': after } = parse(EventsHeadersSchema, req.headers);
    const { run } = await recordOf(req);
    await streamRun(runs.runner, run, res, after);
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
