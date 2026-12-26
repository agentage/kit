import express from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fail } from '../envelope/envelope.js';
import { createLog } from '../log/log.js';
import { errorHandler } from '../server/errors.js';
import { startOn, type TestServer } from '../testing/test-server.js';
import { parseAgentFile } from './agent-file.js';
import { type StartRefusal } from './agent-refusal.js';
import { createAgentRoutes } from './agent-routes.js';
import { type StartAsk } from './agent-routes.types.js';
import { noteOf, type RunNotes, type RunReads } from './agent-run-rows.js';
import { createFakeEngine } from './fake-engine.js';
import { createMemoryRunStore } from './memory-run-store.js';
import { agentRowOf } from './package-agents.js';
import { createRunner, newRunId } from './runner.js';

const FILE = '---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [echo]\n---\nEcho.\n';
const agent = { ...parseAgentFile(FILE), extension: { id: 'one', version: '1.0.0' } };
const engine = createFakeEngine({ callTool: async () => 'pong', mode: 'echo' });
const RUNS = '/agent/one/ask/runs';

// One store for the runner; each caller reads the runs that it started.
const service = () => {
  const store = createMemoryRunStore();
  const owners = new Map<string, string>();
  const notes: RunNotes = new Map();
  const runner = createRunner({ engine, store, where: 'cloud' });
  const runsOf = (caller: string): RunReads => {
    const list: typeof store.list = async (query) => {
      const { runs } = await store.list(query);
      return { runs: runs.filter(({ run }) => owners.get(run) === caller) };
    };
    const read = async (run: string) => (owners.get(run) === caller ? store.read(run) : undefined);
    return { store: { ...store, list, read }, notes };
  };
  const start = async ({ body, caller }: StartAsk<string>) => {
    const id = newRunId();
    owners.set(id, caller);
    notes.set(id, noteOf(body));
    const tools = { kind: 'mcp' as const, url: 'http://127.0.0.1/mcp', allow: ['one_echo'] };
    const model = { provider: 'fake' as const, name: 'echo' };
    const { input } = body;
    await runner.start({ agent, input, tools, model, limits: agent.limits, workDir: '/work' }, id);
    return { id, agent: 'one/ask', version: '1.0.0', status: 'running' as const, session: null };
  };
  return { runner, runsOf, start };
};

let server: TestServer | undefined;
const engineStart = vi.spyOn(engine, 'start');
beforeEach(() => void engineStart.mockClear());
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const serve = async (refuseStart?: () => Promise<StartRefusal | undefined>) => {
  const routes = createAgentRoutes<string>({
    ...service(),
    agents: { rows: async (id) => [agentRowOf(id, agent)], find: async () => agent },
    engine: async () => ({ provider: 'fake', ready: true }),
    callerOf: (req) => {
      const name = req.get('x-caller');
      if (!name) throw fail('UNAUTHORIZED', 'who asks?');
      return name;
    },
    refuseStart,
  });
  const app = express().use(routes);
  app.use(errorHandler(createLog({ extension: 'one', part: 'api' }, () => undefined)));
  const { url } = (server = await startOn(app));
  return (caller: string, path: string, body?: unknown) =>
    fetch(`${url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(caller && { 'x-caller': caller }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
};
const ASK = { input: { question: 'ping' } };

it('starts a run and streams it to its end', async () => {
  const send = await serve(async () => undefined);
  const res = await send('ann', RUNS, { ...ASK, stream: true });
  expect([res.status, res.headers.get('content-type')]).toEqual([200, 'text/event-stream']);
  const types = [...(await res.text()).matchAll(/^event: (.+)$/gm)].map(([, type]) => type);
  expect([types[0], types.at(-1)]).toEqual(['run.started', 'run.completed']);
  expect(engineStart).toHaveBeenCalledTimes(1);
});

it.each([
  [402, 'NO_CREDITS', undefined],
  [429, 'BUDGET_USED', 60],
  [503, 'RUNS_PAUSED', undefined],
])('a refused start is a %i with its code and no engine call', async (status, code, retryAfter) => {
  const send = await serve(async () => ({ status, code, message: 'why', retryAfter }));
  const res = await send('ann', RUNS, ASK);
  expect(res.status).toBe(status);
  expect(res.headers.get('retry-after')).toBe(retryAfter ? String(retryAfter) : null);
  expect(await res.json()).toMatchObject({ error: { code, message: 'why' } });
  const list = await (await send('ann', '/agent/_runs')).json();
  expect(list).toMatchObject({ data: [], meta: { total: 0 } });
  expect(engineStart).not.toHaveBeenCalled();
});

it('gives a caller only the runs that the store gives for it', async () => {
  const send = await serve();
  const { data } = (await (await send('ann', RUNS, ASK)).json()) as { data: { id: string } };
  const at = `${RUNS}/${data.id}`;
  const seen = async (caller: string, path: string) =>
    ((await (await send(caller, path)).json()) as { data: Array<{ id: string }> }).data;
  expect(await seen('ann', '/agent/other/_runs')).toEqual([]);
  for (const path of [RUNS, '/agent/one/_runs', '/agent/_runs']) {
    expect(await seen('ann', path)).toMatchObject([{ id: data.id, title: 'ping' }]);
    expect(await seen('bob', path)).toEqual([]);
  }
  const answer = { request: 'q1', value: 'yes' };
  const statuses = async (caller: string) => [
    (await send(caller, at)).status,
    (await send(caller, `${at}/events`)).status,
    (await send(caller, `${at}/input`, answer)).status,
    (await send(caller, `${at}/cancel`, {})).status,
  ];
  expect(await statuses('bob')).toEqual([404, 404, 404, 404]);
  expect(await statuses('ann')).toEqual([200, 200, 409, 200]);
  expect(await statuses('')).toEqual([401, 401, 401, 401]);
});
