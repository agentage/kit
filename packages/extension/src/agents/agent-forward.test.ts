import { once } from 'node:events';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import { type AddressInfo } from 'node:net';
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
const setup = async (listener: RequestListener, address?: string) => {
  const seen: IncomingMessage[] = [];
  const server = createServer((req, res) => (seen.push(req), listener(req, res)));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  closing.push(() => (server.closeAllConnections(), server.close()));
  const workerUrl = address ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { routes } = createAgentForward({ pkg, tokenCheck, workerUrl: workerUrl || undefined });
  const log = createLog({ extension: 'one', part: 'api' }, () => undefined);
  const build = { commit: 'c', builtAt: '' };
  const mount = (app: { use(r: typeof routes): unknown }) => void app.use(routes);
  const main = await startOn(createPartApp({ pkg, log, build, part: 'api', mount } as never));
  closing.push(main.close);
  const read = (init: RequestInit = {}, authorization = 'Bearer good') =>
    main.fetch('/agent/one/_runs?limit=2', {
      ...init,
      headers: { authorization, ...(init.headers as object) },
    });
  return { seen, read };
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
  const res = await read({ headers: { ...asked, 'x-other': '1' } });
  expect([res.status, await res.text(), res.headers.get('x-own')]).toEqual([429, '{"a":1}', null]);
  expect(Object.fromEntries(res.headers)).toMatchObject({ 'retry-after': '7' });
  expect(res.headers.get('www-authenticate')).toBe('Bearer error="x"');
  expect(seen[0]!.url).toBe('/agent/one/_runs?limit=2');
  expect(seen[0]!.headers).toMatchObject({ ...asked, authorization: 'Bearer good' });
  expect(seen[0]!.headers).not.toHaveProperty('x-other');
});

const open: RequestListener = (_req, res) =>
  void res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');

it('a client that leaves ends the request to the worker', async () => {
  const { seen, read } = await setup(open);
  const client = new AbortController();
  await read({ signal: client.signal });
  expect(seen[0]!.socket.destroyed).toBe(false);
  client.abort();
  await vi.waitFor(() => expect(seen[0]!.socket.destroyed).toBe(true));
});

it('a worker that dies in a stream ends the stream of the client', async () => {
  const { seen, read } = await setup(open);
  const res = await read();
  seen[0]!.socket.destroy();
  await expect(res.text()).rejects.toThrow('terminated');
});

it.each([
  ['no address', ''],
  ['a refused connection', 'http://127.0.0.1:1'],
])('%s is a 503 to try again', async (_name, address) => {
  const { read } = await setup(open, address);
  const res = await read();
  expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5']);
  expect(await res.json()).toMatchObject({ error: { code: 'UNAVAILABLE' } });
});

it('serve and forward together, or one of them twice, is a start error', () => {
  const calls = createAgentsRegistry().agents;
  calls.forward();
  const message = 'ctx.agents: call serve or forward, and only once';
  expect(() => calls.serve({} as ServeAgents)).toThrow(message);
  expect(() => calls.forward()).toThrow(message);
});
