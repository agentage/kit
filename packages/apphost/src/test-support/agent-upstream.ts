import { type RequestListener } from 'node:http';
import express from 'express';
import { createMemoryRunStore } from '@agentage/extension/agents';
import { createAgentRoutes, createLog, errorHandler, fail } from '@agentage/extension/internal';
import { docOf, upstream } from './cloud-upstream.js';

const runId = (minute: number) => `run_${String(minute).padStart(12, '0')}`;
const agentOf = (id: string) => ({
  ...{ id: `${id}/ask`, name: 'ask', title: 'Ask', description: 'Asks', tools: [], model: 'fast' },
  surface: { cli: true, panel: false, tool: false },
  hash: `sha256:${'a'.repeat(64)}`,
});

// The run routes of the kit over a run for each minute; `tokens` are the ones that came.
export const serviceOf = (id: string) => {
  const store = createMemoryRunStore();
  const tokens: string[] = [];
  const state = { status: 0, hang: false };
  const add = (minute: number) => {
    const at = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
    const model = { provider: 'fake' as const, name: 'fake' };
    const of = { agent: `${id}/ask`, version: '1.0.0', hash: 'h', where: 'local' as const, model };
    return store.append(runId(minute), {
      ...{ type: 'run.started', seq: 1, at, run: runId(minute), ...of },
    });
  };
  const callerOf = (req: express.Request) => void tokens.push(req.get('authorization') ?? '');
  const none = async () => Promise.reject(new Error('not used'));
  const app = express();
  app.use((_req, _res, next) => {
    if (state.hang) return;
    next(state.status ? Object.assign(fail('FORBIDDEN', 'no'), { status: state.status }) : null);
  });
  const runner = { handle: () => undefined, subscribe: none };
  const runsOf = () => ({ store, notes: new Map() });
  const agents = { rows: async () => [], find: none };
  const routes = { agents, runner, engine: none, callerOf, runsOf, start: none };
  app.use(createAgentRoutes({ ...routes, hostRuns: false }));
  app.use(errorHandler(createLog({ extension: id, part: 'api' }, () => undefined)));
  return { add, app: app as RequestListener, state, tokens };
};
type Service = ReturnType<typeof serviceOf>;

export const upstreamOf = async (id: string, service?: Service) => {
  const doc = docOf(id, ['api']);
  const up = await upstream(service ? { ...doc, agents: [agentOf(id)] } : doc);
  up.custom = (req, res) => {
    if (!service || !req.url?.startsWith('/agent/')) return false;
    service.app(req, res);
    return true;
  };
  return { id, address: up.address };
};
