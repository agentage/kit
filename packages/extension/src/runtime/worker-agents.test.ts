import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type AgentRow } from '../agents/agent-row.schema.js';
import { type RunReads } from '../agents/agent-run-rows.js';
import { createFakeEngine } from '../agents/fake-engine.js';
import { createMemoryRunStore } from '../agents/memory-run-store.js';
import { type AgentDefinition, type AgentEngine } from '../agents/runner.types.js';
import { type AgentCaller } from '../api/agents-registry.js';
import { type ApiContext } from '../api/routes.js';
import { AGENTS_HEADER } from '../discovery/discovery.js';
import { dataDatabases } from '../host/data-databases.js';
import { serveHost, type ServedHost } from '../host/serve-host.js';
import { readManifest } from '../manifest/read-manifest.js';
import { type McpContext } from '../mcp/tools.js';
import { HOSTED_MANIFEST } from '../test-support/hosted-fixture.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { json, tempPackage } from '../test-support/packages.js';
import { type WorkerContext } from '../worker/worker.types.js';

const agent = (name: string) =>
  `---\nname: ${name}\ntitle: A\ndescription: A\ntools: [echo]\ncloud: true\n---\nEcho.\n`;
const part = (name: string) =>
  `export const create = (ctx) => globalThis.workerParts.${name}(ctx);`;
const parts = { api: true, mcp: true, worker: true, agents: true };
const FILES = {
  'package.json': json({
    ...HOSTED_MANIFEST,
    agentage: { id: 'one', parts, databases: { runs: {} } },
  }),
  'dist/api/index.js': part('api'),
  'dist/mcp/index.js': part('mcp'),
  'dist/worker/index.js': part('worker'),
  'src/agents/ask.agent.md': agent('ask'),
  'src/agents/loop.agent.md': agent('loop'),
};
const RUNS = '/agent/one/ask/runs';
const LOOP = '/agent/one/loop/runs';

const mcp = ({ tool }: McpContext) =>
  tool('echo', { description: 'E', input: z.object({ msg: z.string() }) }, ({ msg }, caller) => ({
    said: `${msg} ${caller?.sub}`,
  }));

const api = ({ agents, route }: ApiContext) => {
  route('get', '/ping', { summary: 'P', scope: 'public', output: z.object({}) }, () => ({}));
  agents.forward();
};

let issuer: TestIssuer;
const served: ServedHost[] = [];
beforeEach(async () => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  issuer = await startIssuer();
});
afterEach(async () => {
  for (const { server, host } of served.splice(0)) {
    await host.stop();
    server.closeAllConnections();
    server.close();
  }
  await issuer.close();
  vi.restoreAllMocks();
});

// The runs of each user in memory; each event is also written with ctx.db().
const workerOf = (reads: Record<string, RunReads>) => (ctx: WorkerContext) => {
  const runsOf = ({ sub }: AgentCaller) => {
    const store = createMemoryRunStore();
    const append: typeof store.append = async (run, event) => {
      await ctx.db('runs').run('INSERT', [event.type]);
      await store.append(run, event);
    };
    return (reads[sub] ??= { store: { ...store, append }, notes: new Map() });
  };
  const start: (mode?: 'loop') => AgentEngine['start'] = (mode) => (spec, emit) => {
    const tools = spec.tools.kind === 'handlers' ? spec.tools.tools : [];
    const callTool = async (_name: string, args: unknown) => tools[0]!.call(args);
    return createFakeEngine({ callTool, mode, everyMs: 1000 }).start(spec, emit);
  };
  const engineOf = ({ name }: AgentDefinition) => ({
    engine: { start: start(name === 'loop' ? 'loop' : undefined) },
    model: { provider: 'fake' as const, name: 'echo' },
  });
  ctx.agents.serve({ engineOf, stateOf: () => ({ provider: 'fake', ready: true }), runsOf });
};

const senderTo =
  (url: string) =>
  async (authorization: string, path: string, body?: object, more = {}) => {
    const headers = { 'content-type': 'application/json', authorization, [AGENTS_HEADER]: '1' };
    const init = body && { method: 'POST', body: JSON.stringify(body) };
    return fetch(`${url}${path}`, { headers: { ...headers, ...more }, ...init });
  };

const setup = async (mainUrl?: string, parts = 'worker', tools: typeof mcp = mcp) => {
  const reads: Record<string, RunReads> = {};
  Object.assign(globalThis, { workerParts: { api, mcp: tools, worker: workerOf(reads) } });
  const dir = await tempPackage(FILES);
  const bearers = new Set<string | null>();
  const data: typeof fetch = async (_url, init) => {
    bearers.add(new Headers(init?.headers).get('authorization'));
    return Response.json({ success: true, data: { changes: 1 } });
  };
  const target = { url: 'http://data.test', key: 'ab'.repeat(16), fetch: data };
  const databases = dataDatabases(await readManifest(dir), target);
  const open = async (env: Record<string, string>) => {
    const auth = {
      AGENTAGE_ISSUER: issuer.url,
      AGENTAGE_AUDIENCE: AUDIENCE,
      AGENTAGE_ORIGIN: ORIGIN,
    };
    const base = { PORT: '0', AGENTAGE_HOST_BIND: 'all', AGENTAGE_EXTENSION_DIR: dir, ...auth };
    const exit = vi.fn();
    const host = await serveHost({ ...base, ...env }, { exit, signals: [], databases });
    served.push(host);
    const { port } = host.server.address() as AddressInfo;
    return { ...host, exit, url: `http://127.0.0.1:${port}` };
  };
  const main = mainUrl ?? (await open({ AGENTAGE_PARTS: 'mcp' })).url;
  const worker = await open({ AGENTAGE_PARTS: parts, ...(main && { AGENTAGE_MAIN_URL: main }) });
  return { worker, send: senderTo(worker.url), reads, bearers, open };
};

// The main service and the worker, each with the address of the other one.
const setupForward = async () => {
  const taken = createServer().listen(0, '127.0.0.1');
  await once(taken, 'listening');
  const { port } = taken.address() as AddressInfo;
  await new Promise((resolve) => taken.close(resolve));
  const { worker, open } = await setup(`http://127.0.0.1:${port}`);
  const env = { PORT: `${port}`, AGENTAGE_PARTS: 'api,mcp', AGENTAGE_WORKER_URL: worker.url };
  const main = await open(env);
  return { worker, main, send: senderTo(main.url), direct: senderTo(worker.url) };
};

const ask = (stream = true) => ({ input: { msg: 'hi' }, stream });
const bearer = (sub: string, verb = 'write', more = {}) =>
  issuer.bearer({ sub, scope: `one:${verb}`, ...more });
const dataOf = async (res: Response) => ((await res.json()) as { data: unknown }).data;

it('runs an agent with a tool of the main service, and gives its run to its user only', async () => {
  const { send, bearers } = await setup();
  const [ann, bob] = [await bearer('ann'), await bearer('bob')];
  const text = await (await send(ann, RUNS, ask())).text();
  expect(text).toMatch(/"tool":"one_echo"[^]*"ok":true[^]*hi ann[^]*event: run\.completed/);
  const id = /"run":"(\w+)"/.exec(text)![1]!;
  expect(await dataOf(await send(ann, `${RUNS}/${id}`))).toMatchObject({ id, status: 'completed' });
  expect(await (await send(ann, `${RUNS}/${id}/events`)).text()).toBe(text);
  expect(await dataOf(await send(ann, '/agent/one/_runs'))).toMatchObject([{ id }]);
  expect(await dataOf(await send(bob, '/agent/one/_runs'))).toEqual([]);
  expect((await send(bob, `${RUNS}/${id}`)).status).toBe(404);
  const { id: second } = (await dataOf(await send(ann, LOOP, ask(false)))) as { id: string };
  const cancelled = await send(ann, `${LOOP}/${second}/cancel`, {});
  expect(await dataOf(cancelled)).toEqual({ id: second, status: 'cancelled' });
  expect([...bearers]).toEqual([ann]);
  // The rows are for the api part to publish.
  const document = await (await send('', '/.well-known/agentage-extension.json')).json();
  expect(document).not.toHaveProperty('agents');
  expect((await dataOf(await send(ann, '/agent/one'))) as AgentRow[]).toHaveLength(2);
});

it('checks each token itself; an unread key set is a 503', async () => {
  const { send } = await setup();
  const status = async (token: string, body?: object) => (await send(token, RUNS, body)).status;
  const good = await bearer('ann');
  expect(await status('', ask())).toBe(401);
  expect(await status(`${good.slice(0, -8)}AAAAAAAA`, ask())).toBe(401);
  expect(await status(await bearer('ann', 'write', { aud: 'other.example' }), ask())).toBe(401);
  const short = await bearer('ann', 'write', { ttlSeconds: 1 });
  await new Promise((later) => setTimeout(later, 1100));
  expect(await status(short, ask())).toBe(401);
  const read = await bearer('ann', 'read');
  expect([await status(read, ask()), await status(read)]).toEqual([403, 200]);
  await issuer.close();
  const { send: blind } = await setup('http://127.0.0.1:9');
  const res = await blind(good, '/agent/one');
  expect([res.status, await res.text()]).toEqual([503, expect.stringContaining('Token keys')]);
});

it('a stop ends a live run before the drain, with its reason in the record and the event', async () => {
  const { send, worker, reads } = await setup();
  const ann = await bearer('ann');
  const res = await send(ann, LOOP, ask());
  const from = performance.now();
  worker.stop();
  // The open stream would hold the drain up to its limit, and then the exit code is 1.
  await vi.waitFor(() => expect(worker.exit).toHaveBeenCalledWith(0), 5000);
  expect(performance.now() - from).toBeLessThan(5000);
  const reason = 'the process stopped';
  expect(await res.text()).toMatch(
    new RegExp(`event: run.cancelled\\ndata: .*"${reason}".*\\n\\n$`)
  );
  const { runs } = await reads['ann']!.store.list({ limit: 1 });
  expect(runs).toMatchObject([{ status: 'cancelled', reason }]);
});

it('needs the address of the main service at the start, and a main service that answers', async () => {
  await expect(setup('')).rejects.toThrow('a worker that serves agents needs AGENTAGE_MAIN_URL');
  const { send } = await setup('http://127.0.0.1:9');
  const res = await send(await bearer('ann'), RUNS, ask());
  expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5']);
});

it('needs no address in one process with the mcp part, also when that has no tool', async () => {
  const { send } = await setup('', 'mcp,worker', () => undefined);
  expect((await send(await bearer('ann'), '/agent/one')).status).toBe(200);
});

const DOC = '/.well-known/agentage-extension.json';

it('one process with api and worker: forward leaves the paths to serve, and lists the agents', async () => {
  const { send } = await setup('', 'api,mcp,worker');
  expect(await (await send(await bearer('ann'), RUNS, ask())).text()).toContain('run.completed');
  expect(await (await send('', DOC)).json()).toHaveProperty('agents.length', 2);
});

it('forward: a run in the worker, its tool in the main service, for its user only', async () => {
  const { send } = await setupForward();
  const [ann, bob] = [await bearer('ann'), await bearer('bob')];
  const text = await (await send(ann, RUNS, ask())).text();
  expect(text).toMatch(/"tool":"one_echo"[^]*"ok":true[^]*hi ann[^]*event: run\.completed/);
  const id = /"run":"(\w+)"/.exec(text)![1]!;
  expect(await dataOf(await send(ann, '/agent/one/_runs?limit=1'))).toMatchObject([{ id }]);
  expect(await dataOf(await send(bob, '/agent/one/_runs'))).toEqual([]);
  expect((await send(bob, `${RUNS}/${id}`)).status).toBe(404);
  expect(await (await send(ann, '/agent/one')).json()).toMatchObject({ meta: { engine: {} } });
  expect(await (await send('', DOC)).json()).toHaveProperty('agents.length', 2);
});

it('forward: events come one by one; a stop of the main service ends its streams, not the run', async () => {
  const { send, direct, main } = await setupForward();
  const ann = await bearer('ann');
  const live = (await send(ann, LOOP, ask())).body!.pipeThrough(new TextDecoderStream());
  let text = '';
  const reader = live.getReader();
  while (!text.includes('event: ')) text += (await reader.read()).value ?? '';
  const id = /"run":"(\w+)"/.exec(text)![1]!;
  const status = async () => dataOf(await direct(ann, `${LOOP}/${id}`));
  expect(await status()).toMatchObject({ status: 'running' });
  const after = { 'last-event-id': '1' };
  const resumed = await send(ann, `${LOOP}/${id}/events`, undefined, after);
  main.stop();
  await vi.waitFor(() => expect(main.exit).toHaveBeenCalledWith(0), 5000);
  expect(await resumed.text()).not.toContain('id: 1\n');
  expect(await status()).toMatchObject({ status: 'running' });
});

it('forward: a cancel ends the run and its resumed stream', async () => {
  const { send } = await setupForward();
  const ann = await bearer('ann');
  const { id } = (await dataOf(await send(ann, LOOP, ask(false)))) as { id: string };
  const resumed = await send(ann, `${LOOP}/${id}/events`, undefined, { 'last-event-id': '1' });
  await send(ann, `${LOOP}/${id}/cancel`, {});
  expect(await resumed.text()).toMatch(/^: open\n\nid: 2\n[^]*event: run\.cancelled/);
});

it('forward: with no worker an agent is a 503, and the main service still answers', async () => {
  const { send, worker } = await setupForward();
  worker.server.closeAllConnections();
  worker.server.close();
  const ann = await bearer('ann');
  const res = await send(ann, '/agent/one/_runs');
  expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5']);
  expect(await res.json()).toMatchObject({ error: { code: 'UNAVAILABLE' } });
  expect((await send('', '/api/one/ping')).status).toBe(200);
  expect(await (await send('', DOC)).json()).toHaveProperty('agents.length', 2);
});
