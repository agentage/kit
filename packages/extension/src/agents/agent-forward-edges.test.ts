import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  request,
  type RequestListener,
  type RequestOptions,
} from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import express, { type Express } from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { type TokenCheck } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { createLog } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { BODY_LIMIT, createPartApp } from '../server/app.js';
import { errorHandler } from '../server/errors.js';
import { startOn } from '../testing/test-server.js';
import type * as target from '../mcp-client/target-of.js';
import { createAgentForward } from './agent-forward.js';

// A test replaces the resolver of the forward, so nothing leaves loopback.
const dial = vi.hoisted(() => ({ options: {} as RequestOptions }));
vi.mock('../mcp-client/target-of.js', async (load) => {
  const { targetOf } = await load<typeof target>();
  const send = (options: RequestOptions) => request({ ...options, ...dial.options });
  return { targetOf: (url: string) => ({ ...targetOf(url), send }) };
});

const TOKEN = 'secret-token-of-ann';
const PATH = '/agent/one/ask/runs';
const pkg = { version: '1.0.0', agentage: { id: 'one', parts: {} } } as ExtensionPackage;
const tokenCheck: TokenCheck = async (authorization) => {
  if (authorization !== `Bearer ${TOKEN}`) throw fail('UNAUTHORIZED', 'bad token');
  return null;
};

const closing: Array<() => unknown> = [];
afterEach(async () => {
  dial.options = {};
  await Promise.all(closing.splice(0).map((close) => close()));
});

interface Sent {
  path?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

// node:http sends a path and headers as given; fetch would clean them.
const setup = async (worker: RequestListener) => {
  const seen: IncomingMessage[] = [];
  const server = createServer((req, res) => (seen.push(req), worker(req, res)));
  await once(server.listen(0, '127.0.0.1'), 'listening');
  closing.push(() => (server.closeAllConnections(), server.close()));
  const { port } = server.address() as AddressInfo;
  const { routes } = createAgentForward({
    pkg,
    tokenCheck,
    workerUrl: `http://127.0.0.1:${port}`,
  });
  const lines: string[] = [];
  const log = createLog({ extension: 'one', part: 'api' }, (line) => void lines.push(line));
  const mount = (app: Express) => void app.use(routes);
  const build = { commit: 'c', builtAt: '' };
  const main = await startOn(createPartApp({ pkg, log, build, part: 'api', mount } as never));
  closing.push(main.close);
  const at = Number(new URL(main.url).port);
  const send = async ({ path = PATH, headers = {}, body }: Sent = {}) => {
    const all = { authorization: `Bearer ${TOKEN}`, ...headers };
    const method = body === undefined ? 'GET' : 'POST';
    const to = { host: '127.0.0.1', port: at, path, method, headers: all, agent: false } as const;
    const [res] = (await once(request(to).end(body), 'response')) as [IncomingMessage];
    return { status: res.statusCode, headers: res.headers, body: await text(res) };
  };
  return { seen, lines, send, at };
};

const answer: RequestListener = (_req, res) => void res.end('{}');

const unknown: RequestOptions['lookup'] = (name, _options, done) =>
  done(Object.assign(new Error(`ENOTFOUND ${name}`), { code: 'ENOTFOUND' }), '');

it.each([
  ['a name that does not resolve', unknown, 0],
  ['a connect that never completes', () => undefined, 1900],
])(
  '%s is a 503, and neither the answer nor the log has the token',
  async (_name, lookup, least) => {
    dial.options = { host: 'one-worker', lookup };
    const { send, seen, lines } = await setup(answer);
    const from = performance.now();
    const res = await send();
    const ms = performance.now() - from;
    expect([res.status, res.headers['retry-after']]).toEqual([503, '5']);
    expect(ms).toBeGreaterThanOrEqual(least);
    expect(ms).toBeLessThan(3000);
    expect(seen).toHaveLength(0);
    expect(lines.join()).toContain('do not answer');
    expect(res.body + lines.join()).not.toMatch(new RegExp(`${TOKEN}|one-worker|127\\.0\\.0\\.1`));
  }
);

it('only the connect has a limit: a slow answer and a quiet stream are not cut', async () => {
  const { send } = await setup(async (req, res) => {
    const stream = req.url!.endsWith('/events');
    if (stream) res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': open\n\n');
    await sleep(2300);
    res.end('late');
  });
  const [slow, stream] = await Promise.all([send(), send({ path: `${PATH}/r1/events` })]);
  expect([slow.status, slow.body]).toEqual([200, 'late']);
  expect([stream.status, stream.body]).toEqual([200, ': open\n\nlate']);
});

it('does not pass on the cookie, the host or the hop headers of the client', async () => {
  const { send, seen } = await setup(answer);
  const hop = { te: 'trailers', 'keep-alive': 'timeout=9', 'proxy-authorization': 'Basic x' };
  const own = { cookie: 'session=1', host: 'evil.example', 'x-forwarded-for': '1.2.3.4' };
  await send({ headers: { ...hop, ...own, connection: 'keep-alive, x-own', 'x-own': '1' } });
  const { host, connection, agcid, authorization, ...rest } = seen[0]!.headers;
  expect(host).toMatch(/^127\.0\.0\.1:\d+$/);
  expect([connection, authorization]).toEqual(['close', `Bearer ${TOKEN}`]);
  expect(agcid).toEqual(expect.any(String));
  expect(rest).toEqual({});
});

it('gives the client no cookie, hop header or redirect of the worker', async () => {
  const bad = { 'set-cookie': 'a=1', location: 'http://evil.example', 'keep-alive': 'timeout=9' };
  const { send } = await setup((_req, res) => {
    res.writeHead(302, { ...bad, 'transfer-encoding': 'chunked', 'x-own': '1' });
    res.end('body');
  });
  const { status, headers, body } = await send();
  expect([status, body]).toEqual([302, 'body']);
  for (const name of ['set-cookie', 'location', 'keep-alive', 'x-own'])
    expect(headers).not.toHaveProperty(name);
});

it.each([
  ['another id', '/agent/two/_runs', 404],
  ['a second host in the path', '//evil.example/agent/one', 404],
  ['a traversal inside the id', '/agent/one%2F..%2Ftwo/_runs', 404],
  ['an absolute URL', 'http://evil.example/agent/one/_runs', 200],
  ['a traversal', '/agent/one/../../api/one/x', 200],
  ['encoded slashes', '/agent/one/..%2F..%2Fapi', 200],
])('%s in the path never changes the worker', async (_name, path, status) => {
  const { send, seen } = await setup(answer);
  expect((await send({ path })).status).toBe(status);
  // As sent: the worker matches the same text, and it checks the token again.
  expect(seen.map(({ url }) => url)).toEqual(status === 200 ? [path] : []);
});

it('the body limit is that of the worker: a 413 comes back in the envelope', async () => {
  const quiet = createLog({ extension: 'one', part: 'worker' }, () => undefined);
  const worker = express().use(express.json({ limit: BODY_LIMIT }), errorHandler(quiet));
  const { send } = await setup(worker);
  const headers = { 'content-type': 'application/json' };
  const res = await send({ headers, body: Buffer.alloc(3 * 1024 * 1024, 'a') });
  expect([res.status, JSON.parse(res.body)]).toMatchObject([
    413,
    { error: { code: 'PAYLOAD_TOO_LARGE' } },
  ]);
});

it('a 503 in the middle of an upload leaves the connection of the client usable', async () => {
  dial.options = { host: 'one-worker', lookup: unknown };
  const { at } = await setup(answer);
  const body = Buffer.alloc(16 * 1024 * 1024);
  const socket = connect(at, '127.0.0.1');
  closing.push(() => socket.destroy());
  const head = `HTTP/1.1\r\nhost: a\r\nauthorization: Bearer ${TOKEN}\r\n`;
  let got = '';
  socket.on('data', (chunk) => (got += chunk));
  socket.write(`POST ${PATH} ${head}content-length: ${body.length}\r\n\r\n`);
  socket.write(body);
  socket.write(`GET /health ${head}\r\n`);
  await vi.waitFor(() => expect(got).toMatch(/ 503 [^]*HTTP\/1\.1 200 /), 2000);
});
