import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type AgentCaller, type ServeAgents } from '../api/agents-registry.js';
import { type ApiContext } from '../api/routes.js';
import { currentBearer, currentCaller } from '../auth/caller-scope.js';
import { partAuth } from '../auth/part-auth.js';
import { tokenSourcesOf } from '../auth/token-check.js';
import { createTestContext } from '../context/test-context.js';
import { hostWith } from '../host/host-extension.js';
import { type McpContext } from '../mcp/tools.js';
import { AGENTS_HEADER } from '../discovery/discovery.js';
import { DiscoveryDocumentSchema } from '../discovery/discovery.schema.js';
import { HOSTED_MANIFEST } from '../test-support/hosted-fixture.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { json, tempPackage } from '../test-support/packages.js';
import { startOn } from '../testing/test-server.js';
import { type RunReads } from './agent-run-rows.js';
import { createFakeEngine } from './fake-engine.js';
import { createMemoryRunStore } from './memory-run-store.js';
import { type AgentEngine, type RunSpec, type Turn } from './runner.types.js';

const file = (name: string, more: string) =>
  `---\nname: ${name}\ntitle: A\ndescription: A\n${more}\n---\nEcho.\n`;
const part = (name: string) => `export const create = (ctx) => globalThis.agentParts.${name}(ctx);`;
const parts = { api: true, mcp: true, agents: true };
const PARTS = {
  'package.json': json({ ...HOSTED_MANIFEST, agentage: { id: 'one', parts } }),
  'dist/api/index.js': part('api'),
  'dist/mcp/index.js': part('mcp'),
};
const AGENTS: Record<string, string> = {
  'src/agents/ask.agent.md': file('ask', 'tools: [echo]\ncloud: true\nlimits: { seconds: 600 }'),
  'src/agents/admin.agent.md': file('admin', 'tools: [wipe]\ncloud: true'),
  'src/agents/bad.agent.md': file('bad', 'tools: [gone]\ncloud: true'),
  'src/agents/home.agent.md': file('home', 'tools: [echo]'),
};
const RUNS = '/agent/one/ask/runs';
const ASK = { input: { msg: 'hi' } };
const STREAM = { ...ASK, stream: true };

const callTool = ({ tools }: RunSpec, name: string, args: unknown) =>
  (tools.kind === 'handlers' ? tools.tools : []).find((tool) => tool.name === name)!.call(args);
const mcp = ({ tool }: McpContext) => {
  const input = z.object({ msg: z.string() });
  tool('echo', { description: 'E', input }, ({ msg }, caller) => {
    const { sub } = JSON.parse(atob(currentBearer()!.split('.')[1]!)) as { sub: string };
    return { said: [msg, caller?.sub, currentCaller()?.sub, sub].join(' ') };
  });
  tool('wipe', { description: 'W', input, scope: 'admin' }, () => ({}));
};

let issuer: TestIssuer;
const closing: Array<() => Promise<void>> = [];
beforeEach(async () => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  issuer = await startIssuer();
});
afterEach(async () => {
  await Promise.all([...closing.splice(0), issuer.close].map((close) => close()));
  vi.restoreAllMocks();
});

const serve = async (
  over: Partial<ServeAgents> = {},
  { localOnly = false, hang = false, agents = AGENTS } = {}
) => {
  const reads: Record<string, RunReads> = {};
  const [specs, writers]: [RunSpec[], string[]] = [[], []];
  const start: AgentEngine['start'] = async (spec, emit) => {
    specs.push(spec);
    const stay = async () => undefined;
    if (hang) return { done: new Promise(() => undefined), answer: stay, cancel: stay };
    return createFakeEngine({ callTool: (...ask) => callTool(spec, ...ask) }).start(spec, emit);
  };
  const runsOf = ({ sub }: AgentCaller) => {
    const store = createMemoryRunStore();
    const append: typeof store.append = async (run, event) => {
      writers.push(`${sub} ${currentCaller()?.sub} ${event.type}`);
      await store.append(run, event);
    };
    return (reads[sub] ??= { store: { ...store, append }, notes: new Map() });
  };
  const model = { provider: 'fake' as const, name: 'echo' };
  const engineOf = vi.fn(() => ({ engine: { start }, model }));
  const stateOf = ({ sub }: AgentCaller) => ({ provider: sub, ready: false, code: 'NO_KEY' });
  const api = ({ agents }: ApiContext) => agents.serve({ engineOf, stateOf, runsOf, ...over });
  Object.assign(globalThis, { agentParts: { api, mcp } });
  const env = { AGENTAGE_ISSUER: issuer.url, AGENTAGE_AUDIENCE: AUDIENCE, AGENTAGE_ORIGIN: ORIGIN };
  const host = await hostWith(
    await tempPackage({ ...PARTS, ...agents }),
    { dataDir: '', localOnly },
    { guard: (_pkg, log) => partAuth(env, 'one', log, []) }
  );
  const server = await startOn(host.app);
  closing.push(host.stop, server.close);
  const send = async (sub: string, path: string, body?: object, ttl = 60, verb = 'write') => {
    const claims = { sub, scope: `one:${verb}`, ttlSeconds: ttl };
    const authorization = sub && (await issuer.bearer(claims));
    const headers = { 'content-type': 'application/json', authorization, [AGENTS_HEADER]: '1' };
    const init = body && { method: 'POST', body: JSON.stringify(body) };
    const res = await server.fetch(path, { headers, ...init });
    const text = await res.text();
    const code = /"code":"(\w+)","message"/.exec(text)?.[1];
    return { text, refusal: [res.status, code] };
  };
  return { reads, specs, writers, engineOf, host, server, send };
};

it('lists the agents, and a run gets the tools, the caller and the store of its user', async () => {
  const { send, reads, engineOf } = await serve();
  const { data, meta } = JSON.parse((await send('ann', '/agent/one', undefined, 60, 'read')).text);
  expect(data).toMatchObject([{ cloud: true }, {}, {}, { name: 'home', cloud: false }]);
  expect(meta).toEqual({ engine: { provider: 'ann', ready: false, code: 'NO_KEY' } });
  expect((await send('', RUNS, ASK)).refusal).toEqual([401, 'UNAUTHORIZED']);
  expect((await send('ann', RUNS, ASK, 60, 'read')).refusal).toEqual([403, 'FORBIDDEN']);
  const home = await send('ann', '/agent/one/home/runs', ASK);
  expect([...home.refusal, engineOf.mock.calls.length]).toEqual([409, 'AGENT_NOT_CLOUD', 0]);
  expect((await send('ann', '/agent/one/bad/runs', ASK)).refusal).toEqual([409, 'AGENT_REFUSED']);
  expect((await send('ann', '/agent/_runs')).refusal).toEqual([404, 'AGENT_NOT_FOUND']);
  const { text } = await send('ann', RUNS, STREAM);
  expect(text).toMatch(/^: open\n\n[^]*"where":"cloud"[^]*hi ann ann ann[^]*run\.completed/);
  const id = /"run":"(\w+)"/.exec(text)![1]!;
  expect(await reads['ann']!.store.read(id)).toMatchObject({ status: 'completed' });
  for (const path of [`${RUNS}/${id}`, `${RUNS}/${id}/events`]) {
    expect((await send('ann', path)).refusal).toEqual([200, undefined]);
    expect((await send('bob', path)).refusal).toEqual([404, 'RUN_NOT_FOUND']);
  }
});

it('keeps two callers apart 2 seconds after the answers, also at a shutdown', async () => {
  const { send, specs, writers, host } = await serve({}, { hang: true });
  await Promise.all([send('ann', RUNS, ASK), send('bob', RUNS, ASK)]);
  expect((await send('ann', RUNS, ASK)).refusal).toEqual([429, 'TOO_MANY_RUNS']);
  await new Promise((later) => setTimeout(later, 2000));
  const said = await Promise.all(specs.map((spec) => callTool(spec, 'one_echo', { msg: 'hi' })));
  expect(said.toSorted()).toEqual(['ann', 'bob'].map((n) => `{"said":"hi ${n} ${n} ${n}"}`));
  await expect(callTool(specs[0]!, 'one_echo', {})).rejects.toThrow('Invalid arguments: msg');
  await host.stop();
  const ends = writers.slice(-2).toSorted();
  expect(ends).toEqual(['ann ann run.cancelled', 'bob bob run.cancelled']);
});

it('a tool over the scope of the caller fails; a session has its turns, a run its limit', async () => {
  const turns: Turn[] = [];
  const no = { status: 402, code: 'NO_CREDITS', message: 'no' };
  const { send, specs } = await serve({
    refuseStart: async ({ caller }) => (caller.sub === 'bob' ? no : undefined),
    historyOf: ({ sub }) => ({
      turnsOf: async ({ session }) => turns.filter(({ question }) => question === sub + session),
      keep: async (_run, { session }) => void turns.push({ question: sub + session, answer: 'a' }),
    }),
    maxSeconds: ({ name }) => (name === 'admin' ? 7 : 999),
  });
  expect((await send('ann', '/agent/one/admin/runs', STREAM)).text).toContain('Needs one:admin');
  expect((await send('bob', RUNS, ASK)).refusal).toEqual([402, 'NO_CREDITS']);
  expect((await send('ann', RUNS, ASK, 25)).refusal).toEqual([401, 'TOKEN_ENDS_SOON']);
  for (const life of [3600, 100]) await send('ann', RUNS, { ...STREAM, session: 's1' }, life);
  expect(specs.map(({ history }) => history?.length)).toEqual([0, 0, 1]);
  const [admin, long, short] = specs.map(({ limits }) => limits.seconds);
  expect([admin, long, Math.abs(79 - short!) < 3]).toEqual([7, 240, true]);
});

it('the hooks of a run read the sources of the token of its caller', async () => {
  const seen: unknown[] = [];
  const stateOf = (caller: AgentCaller) => {
    seen.push(tokenSourcesOf(caller), tokenSourcesOf(currentCaller()));
    return { provider: 'fake', ready: true };
  };
  const { server } = await serve({ stateOf });
  for (const claims of [{ sources: ['memory'] }, { sources: [] }, {}]) {
    const authorization = await issuer.signed({ scope: 'one:read', ...claims });
    expect((await server.fetch('/agent/one', { headers: { authorization } })).status).toBe(200);
  }
  expect(seen).toEqual([['memory'], ['memory'], [], [], undefined, undefined]);
});

const DOC = '/.well-known/agentage-extension.json';

it('lists the agents in the document of a reader that asks for them, with no token', async () => {
  const { send, server } = await serve();
  const { data } = JSON.parse((await send('ann', '/agent/one')).text);
  const doc = JSON.parse((await send('', DOC)).text);
  expect(doc.agents).toEqual(data);
  expect(JSON.stringify(doc)).not.toContain('Echo.');
  expect(DiscoveryDocumentSchema.parse(doc).agents).toEqual(data);
  delete doc.agents;
  expect(await (await server.fetch(DOC)).json()).toEqual(doc);
});

it('the list carries the model label that the service gives; the document does not', async () => {
  const { send } = await serve({
    modelLabelOf: ({ name }) => (name === 'ask' ? 'flash' : undefined),
  });
  const { data } = JSON.parse((await send('ann', '/agent/one', undefined, 60, 'read')).text);
  const rows: Array<Record<string, unknown>> = data;
  expect(rows.find(({ name }) => name === 'ask')).toMatchObject({
    name: 'ask',
    model: 'balanced',
    modelLabel: 'flash',
  });
  const others = rows.filter(({ name }) => name !== 'ask');
  expect(others.map(({ name }) => name)).toEqual(['admin', 'bad', 'home']);
  for (const row of others) expect(row).not.toHaveProperty('modelLabel');
  const doc = JSON.parse((await send('', DOC)).text);
  expect(doc.agents).toHaveLength(4);
  expect(JSON.stringify(doc)).not.toContain('modelLabel');
});

it('a modelLabelOf that throws leaves the row with no label, and the list stands', async () => {
  const { send } = await serve({
    modelLabelOf: ({ name }) => {
      if (name === 'ask') throw new Error('no label');
      return undefined;
    },
  });
  const { text, refusal } = await send('ann', '/agent/one', undefined, 60, 'read');
  expect(refusal).toEqual([200, undefined]);
  const rows: Array<Record<string, unknown>> = JSON.parse(text).data;
  expect(rows.find(({ name }) => name === 'ask')).not.toHaveProperty('modelLabel');
  expect(rows).toHaveLength(4);
});

it('trims the model label, drops an empty one and cuts a long one', async () => {
  const labels: Record<string, string> = { ask: '  fast  ', admin: '   ', bad: 'x'.repeat(60) };
  const { send } = await serve({ modelLabelOf: ({ name }) => labels[name] });
  const rows: Array<Record<string, unknown>> = JSON.parse(
    (await send('ann', '/agent/one', undefined, 60, 'read')).text
  ).data;
  const rowOf = (name: string) => rows.find((row) => row.name === name)!;
  expect(rowOf('ask').modelLabel).toBe('fast');
  expect(rowOf('admin')).not.toHaveProperty('modelLabel');
  expect(rowOf('bad').modelLabel).toBe('x'.repeat(40));
});

it.each([
  ['no agent file can be used', { 'src/agents/ask.agent.md': 'broken' }],
  ['the folder cannot be read', { 'src/agents': 'a file' }],
])('has no list, and starts, when %s', async (_why, agents) => {
  const { send } = await serve({}, { agents });
  const doc = JSON.parse((await send('', DOC)).text);
  expect(doc).not.toHaveProperty('agents');
  expect(DiscoveryDocumentSchema.parse(doc)).toMatchObject({ id: 'one', parts: { api: {} } });
});

it('does nothing in a child of the daemon; a test context has it too', async () => {
  const { send } = await serve({}, { localOnly: true });
  expect(JSON.parse((await send('', DOC)).text)).not.toHaveProperty('agents');
  expect((await send('ann', '/agent/one')).refusal).toEqual([404, 'NOT_FOUND']);
  createTestContext().agents.serve({} as ServeAgents);
});
