import express, { type Request, type RequestHandler, Router } from 'express';
import { ok } from '../envelope/envelope.js';
import { parse } from '../envelope/parse.js';
import { BODY_LIMIT } from '../server/app.js';
import { notFound } from '../server/errors.js';
import { agentErrors, refusedStart } from './agent-refusal.js';
import { type AgentRoutesDeps } from './agent-routes.types.js';
import { extensionRunsRoute, hostRunsRoute, runRoutes } from './agent-run-routes.js';
import {
  AgentParamsSchema,
  ExtensionParamsSchema,
  StartHeadersSchema,
  StartRunSchema,
} from './agent-run.schema.js';
import { streamRun } from './agent-stream.js';

const listOf =
  <Caller>({ agents, engine, callerOf }: AgentRoutesDeps<Caller>): RequestHandler =>
  async (req, res) => {
    const { id } = parse(ExtensionParamsSchema, req.params);
    const rows = await agents.rows(id);
    res.json(ok(rows, { engine: await engine(callerOf(req)) }));
  };

const startOf =
  <Caller>({
    callerOf,
    refuseStart,
    start,
    runner,
    runsOf,
  }: AgentRoutesDeps<Caller>): RequestHandler =>
  async (req, res) => {
    const ref = parse(AgentParamsSchema, req.params);
    const { 'idempotency-key': key } = parse(StartHeadersSchema, req.headers);
    const body = parse(StartRunSchema, req.body);
    const ask = { ref, body, caller: callerOf(req), key };
    const refusal = await refuseStart?.(ask);
    if (refusal) throw refusedStart(refusal);
    const run = await start(ask);
    if (body.stream) return streamRun({ runner, ...runsOf(ask.caller) }, run.id, res);
    res.status(201).json(ok(run));
  };

// The agents of each extension and their runs; the app that mounts it has the kit's errorHandler.
export const createAgentRoutes = <Caller>(deps: AgentRoutesDeps<Caller>): Router => {
  const { agents, runner, runsOf, callerOf } = deps;
  const router = Router();
  const runs = { runner, readsOf: (req: Request) => runsOf(callerOf(req)) };
  // An id has no "_"; the list keeps to the runs of the caller by itself.
  if (deps.hostRuns !== false) hostRunsRoute(router, runs);
  if (deps.guard) router.use('/agent/:id', deps.guard);
  router.get('/agent/:id', listOf(deps));
  extensionRunsRoute(router, runs);
  router.post('/agent/:id/:name/runs', express.json({ limit: BODY_LIMIT }), startOf(deps));
  runRoutes(router, agents, runs);
  // An unknown path here stays a JSON 404, never a page of the shell.
  router.use('/agent', notFound);
  router.use(agentErrors);
  return router;
};
