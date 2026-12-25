import express, { type RequestHandler, Router } from 'express';
import { BODY_LIMIT, notFound, ok, parse } from '@agentage/extension/internal';
import { agentEntryOf } from './agent-lookup.js';
import { agentErrors } from './agent-refusal.js';
import { agentRowsOf } from './agent-rows.js';
import { hostRunsRoute, runRoutes } from './agent-run-routes.js';
import {
  AgentParamsSchema,
  ExtensionParamsSchema,
  StartHeadersSchema,
  StartRunSchema,
} from './agent-run.schema.js';
import { type AgentRuns } from './agent-runs.js';
import { streamRun } from './agent-stream.js';
import { ownAppOnly } from './app-header.js';
import { type Entries } from './entries.js';

// The agents of one extension and their runs, behind the guards of every other daemon path.
export const agentRoutes = (entries: Entries, runs: AgentRuns): Router => {
  const router = Router();
  const list: RequestHandler = async ({ params }, res) => {
    const { id } = parse(ExtensionParamsSchema, params);
    const rows = await agentRowsOf(agentEntryOf(entries, id));
    res.json(ok(rows, { engine: await runs.engine() }));
  };
  const start: RequestHandler = async ({ params, headers, body }, res) => {
    const ref = parse(AgentParamsSchema, params);
    const { 'idempotency-key': key } = parse(StartHeadersSchema, headers);
    const asked = parse(StartRunSchema, body);
    const run = await runs.start(ref, asked, key);
    if (asked.stream) return streamRun(runs.runner, run.id, res);
    res.status(201).json(ok(run));
  };
  // An id has no "_"; the list keeps to the runs of the calling app by itself.
  hostRunsRoute(router, runs);
  router.use('/agent/:id', ownAppOnly);
  router.get('/agent/:id', list);
  router.post('/agent/:id/:name/runs', express.json({ limit: BODY_LIMIT }), start);
  runRoutes(router, entries, runs);
  // An unknown path here stays a JSON 404, never a page of the shell.
  router.use('/agent', notFound);
  router.use(agentErrors);
  return router;
};
