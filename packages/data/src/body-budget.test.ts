import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createBodyBudget } from './body-budget.js';
import { dataApp, dataLog } from './app.js';
import { configFromEnv, type DataConfig } from './config.js';
import { parseDataFile } from './data-file.js';
import { loadKeys } from './keys.js';
import { createReplyGate } from './reply-gate.js';
import { hardenServer } from './server-limits.js';
import { createSqlitePool } from './sqlite-pool.js';
import { DATA_FILE, fixtureDir, KEYS } from './test-support/fixture.js';
import { keys } from './test-support/tokens.js';
import { until } from './test-support/until.js';

const MIB = 2 ** 20;
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

type Up = { port: number; reads: number[] };
const up = async (limits: Partial<DataConfig['limits']> = {}): Promise<Up> => {
  const base = configFromEnv(fixtureDir().env);
  const config = { ...base, limits: { ...base.limits, ...limits } };
  const file = parseDataFile(JSON.stringify(DATA_FILE), 'data.json');
  const ring = await loadKeys(file, config);
  const pool = createSqlitePool();
  const server: Server = createServer(
    dataApp({ config, file, ring, log: dataLog('0') }, { keys, pool })
  );
  hardenServer(server, config);
  const reads: number[] = [];
  server.on('connection', (s) => s.on('close', () => reads.push(s.bytesRead)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  stops.push(() => (server.closeAllConnections(), server.close(), void pool.close()));
  return { port: (server.address() as AddressInfo).port, reads };
};

// A raw request: the head, then `send` bytes of body; resolves with the reply text when the socket closes.
const raw = async (port: number, head: string[], send = 0) => {
  const socket = connect(port, '127.0.0.1');
  let text = '';
  socket.on('data', (d) => (text += d)).on('error', () => undefined);
  socket.write([...head, 'host: x', '', ''].join('\r\n'));
  for (let sent = 0; sent < send && !socket.destroyed; sent += 65536)
    if (!socket.write(Buffer.alloc(65536)))
      await new Promise((done) => socket.once('drain', done).once('close', done));
  if (!socket.destroyed) await new Promise((done) => socket.once('close', done));
  return text;
};

const post = (length?: number, key = KEYS.notes.service) => [
  'POST /v1/db/lite/sql HTTP/1.1',
  'content-type: application/json',
  `x-agentage-service: ${key}`,
  length === undefined ? 'transfer-encoding: chunked' : `content-length: ${length}`,
];

describe('the body budget', () => {
  it('holds a half for each extension and frees once', () => {
    const budget = createBodyBudget(10);
    const free = budget.reserve('a', 5);
    expect(budget.reserve('a', 1)).toBeUndefined();
    expect(budget.reserve('b', 5)).toBeDefined();
    expect(budget.reserve('b', 1)).toBeUndefined();
    free?.();
    free?.();
    expect(budget.reserve('a', 5)).toBeDefined();
    expect(budget.reserve('a', 1)).toBeUndefined();
  });

  it('lets a second reply wait for the first past the limit', async () => {
    const gate = createReplyGate(10);
    const first = await gate(8);
    let second = false;
    const waiting = gate(8).then((free) => ((second = true), free));
    await new Promise((r) => setTimeout(r, 20));
    expect(second).toBe(false);
    first();
    (await waiting)();
  });
});

describe('the body checks of the data route', () => {
  it('refuses a bad key with an 8 MiB body before the body is read', async () => {
    const { port, reads } = await up();
    const text = await raw(port, post(8 * MIB, 'f'.repeat(64)), 8 * MIB);
    expect(text).toMatch(/^HTTP\/1.1 401/);
    await until(() => reads.length === 1);
    expect(reads[0]).toBeLessThan(MIB);
  });

  it('refuses a body with no length (411) and a body over the cap before it is read', async () => {
    const { port, reads } = await up();
    expect(await raw(port, post(undefined))).toMatch(/^HTTP\/1.1 411/);
    expect(await raw(port, post(9 * MIB), 9 * MIB)).toMatch(/^HTTP\/1.1 413/);
    await until(() => reads.length === 2);
    expect(Math.max(...reads)).toBeLessThan(MIB);
  });

  it('answers 429 BUSY with Retry-After when the budget is full, and reads no body', async () => {
    const { port, reads } = await up({ bodyBytes: MIB });
    const text = await raw(port, post(MIB), MIB);
    expect(text).toMatch(/^HTTP\/1.1 429/);
    expect(text).toMatch(/retry-after/i);
    expect(text).toContain('"BUSY"');
    await until(() => reads.length === 1);
    expect(reads[0]).toBeLessThan(MIB);
  });

  it('cuts a body that arrives too slowly', async () => {
    const { port } = await up({ bodyMs: 200 });
    const socket = connect(port, '127.0.0.1').on('error', () => undefined);
    socket.write([...post(1000), 'host: x', '', 'ab'].join('\r\n'));
    await new Promise((done) => socket.once('close', done));
  });

  it('closes the socket after a refusal that left the body unread, and runs no request in that body', async () => {
    const { port } = await up();
    const smuggled = 'GET /health HTTP/1.1\r\nhost: x\r\n\r\n';
    const socket = connect(port, '127.0.0.1').on('error', () => undefined);
    let text = '';
    socket.on('data', (d) => (text += d));
    const head = post(100_000, 'f'.repeat(64));
    socket.write([...head, 'host: x', '', smuggled].join('\r\n'));
    await once(socket, 'close');
    expect(text.match(/^HTTP\/1\.1 /gm)).toEqual(['HTTP/1.1 ']);
    expect(text).toMatch(/^HTTP\/1.1 401/);
    expect(text).toMatch(/^connection: close\r$/im);
  });
});
