import { once } from 'node:events';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import { type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createAgentsRegistry, type ServeAgents } from '../api/agents-registry.js';
import { type TokenCheck } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { createLog } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { createPartApp } from '../server/app.js';
import { startOn } from '../testing/test-server.js';
import { createAgentForward } from './agent-forward.js';

const pkg = { version: '1.0.0', agentage: { id: 'one', parts: {} } } as ExtensionPackage;
const tokenCheck: TokenCheck = async (authorization, access) => {
  if (authorization !== 'Bearer good') throw fail('UNAUTHORIZED', 'bad token');
  if (access === 'write') throw fail('FORBIDDEN', 'Needs one:write');
  return null;
};

const closing: Array<() => unknown> = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

// The routes in front of a worker that answers with `listener`; seen: the requests that reached it.
const setup = async (listener: RequestListener, address?: string, answerMs?: number) => {
  const seen: IncomingMessage[] = [];
  const server = createServer((req, res) => (seen.push(req), listener(req, res)));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  closing.push(() => (server.closeAllConnections(), server.close()));
  const workerUrl = address ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const lines: string[] = [];
  const log = createLog({ extension: 'one', part: 'api' }, (line) => void lines.push(line));
  const { routes, stop } = createAgentForward({
    ...{ pkg, log, tokenCheck, answerMs },
    workerUrl: workerUrl || undefined,
  });
  const build = { commit: 'c', builtAt: '' };
  const mount = (app: { use(r: typeof routes): unknown }) => void app.use(routes);
  const main = await startOn(createPartApp({ pkg, log, build, part: 'api', mount } as never));
  closing.push(main.close);
  const read = (init: RequestInit = {}, authorization = 'Bearer good') =>
    main.fetch('/agent/one/_runs?limit=2', {
      ...init,
      headers: { authorization, ...(init.headers as object) },
    });
  // The failures of the worker in the log, by message and code.
  const failures = () =>
    lines
      .map((line) => JSON.parse(line) as { msg: string; fields: { code?: string } })
      .filter(({ msg }) => msg.startsWith('the worker of one failed'))
      .map(({ msg, fields }) => [msg.split(' ')[5], fields.code]);
  return { seen, read, stop, lines, failures };
};

it('refuses a bad token and a missing scope before the worker gets a request', async () => {
  const { seen, read } = await setup((_req, res) => res.end('{}'));
  expect((await read({}, 'Bearer bad')).status).toBe(401);
  expect((await read({ method: 'POST', body: '{}' })).status).toBe(403);
  expect(seen).toHaveLength(0);
  expect((await read()).status).toBe(200);
  expect(seen).toHaveLength(1);
});

it('passes only the headers of the contract, and keeps the refusal of the worker', async () => {
  const refusal = { 'retry-after': '7', 'www-authenticate': 'Bearer error="x"', 'x-own': '1' };
  const { seen, read } = await setup((_req, res) => res.writeHead(429, refusal).end('{"a":1}'));
  const asked = { accept: 'text/event-stream', 'last-event-id': '4', 'idempotency-key': 'k' };
  const who = { 'user-agent': 'curl/8', 'x-client': 'c', 'x-client-type': 'test', agsid: 's' };
  const caller = { ...who, traceparent: `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01` };
  const res = await read({ headers: { ...asked, ...caller, 'x-other': '1' } });
  expect([res.status, await res.text(), res.headers.get('x-own')]).toEqual([429, '{"a":1}', null]);
  expect(Object.fromEntries(res.headers)).toMatchObject({ 'retry-after': '7' });
  expect(res.headers.get('www-authenticate')).toBe('Bearer error="x"');
  expect(seen[0]!.url).toBe('/agent/one/_runs?limit=2');
  expect(seen[0]!.headers).toMatchObject({ ...asked, ...caller, authorization: 'Bearer good' });
  expect(seen[0]!.headers).not.toHaveProperty('x-other');
});

const open: RequestListener = (_req, res) =>
  void res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');

it('a client that leaves ends the request to the worker', async () => {
  const { seen, read, failures } = await setup(open);
  const client = new AbortController();
  await read({ signal: client.signal });
  expect(seen[0]!.socket.destroyed).toBe(false);
  client.abort();
  await vi.waitFor(() => expect(seen[0]!.socket.destroyed).toBe(true));
  await sleep(50);
  expect(failures()).toEqual([]);
});

it('a worker that dies in a stream ends the stream of the client, and the log has the code', async () => {
  const { seen, read, lines, failures } = await setup(open);
  const res = await read();
  seen[0]!.socket.destroy();
  await expect(res.text()).rejects.toThrow('terminated');
  expect(failures()).toEqual([['in', 'ECONNRESET']]);
  expect(lines.join()).not.toMatch(/good|127\.0\.0\.1/);
});

it('a stop ends an open stream, and the next request is a 503 that no worker sees', async () => {
  const { seen, read, stop, failures } = await setup(open);
  const res = await read();
  await stop();
  expect(await res.text()).toBe(': open\n\n');
  const late = await read();
  expect([late.status, late.headers.get('retry-after')]).toEqual([503, '5']);
  expect(seen).toHaveLength(1);
  expect(failures()).toEqual([]);
});

it('a worker that accepts and never answers is a 503, and its request ends', async () => {
  const { seen, read, failures } = await setup(() => undefined, undefined, 150);
  const from = performance.now();
  const res = await read();
  expect(performance.now() - from).toBeLessThan(1500);
  expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5']);
  expect(failures()).toEqual([['before', 'ANSWER_TIMEOUT']]);
  await vi.waitFor(() => expect(seen[0]!.socket.destroyed).toBe(true));
});

it('a stream that is longer than the limit of the answer is not cut', async () => {
  const slow: RequestListener = async (req, res) => {
    await sleep(20);
    open(req, res);
    await sleep(1000);
    res.end('late');
  };
  const { read, failures } = await setup(slow, undefined, 500);
  expect(await (await read()).text()).toBe(': open\n\nlate');
  expect(failures()).toEqual([]);
});

it.each([
  ['no address', '', []],
  ['a refused connection', 'http://127.0.0.1:1', [['before', 'ECONNREFUSED']]],
])('%s is a 503 to try again', async (_name, address, logged) => {
  const { read, lines, failures } = await setup(open, address);
  const res = await read();
  expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5']);
  expect(await res.json()).toMatchObject({ error: { code: 'UNAVAILABLE' } });
  expect(failures()).toEqual(logged);
  expect(lines.join()).not.toMatch(/good|127\.0\.0\.1/);
});

it('serve and forward together, or one of them twice, is a start error', () => {
  const calls = createAgentsRegistry().agents;
  calls.forward();
  const message = 'ctx.agents: call serve or forward, and only once';
  expect(() => calls.serve({} as ServeAgents)).toThrow(message);
  expect(() => calls.forward()).toThrow(message);
});
