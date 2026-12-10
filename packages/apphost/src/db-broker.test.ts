import { EventEmitter } from 'node:events';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DAEMON_FILE_BYTES,
  hasAuthorizer,
  inlineExecutor,
  type OpenDatabaseInput,
  REQUEST_CAPS,
  type ExecutorOf,
} from '@agentage/extension/internal';
import { tempDir } from '../../extension/src/test-support/packages.js';
import { createBroker, type BrokerChannel, type BrokerTargets } from './db-broker.js';

// An own handle opens as write: it needs setAuthorizer (Node 24.10), as the daemon does.
const itFile = (await hasAuthorizer()) ? it : it.skip;

// A child's IPC channel: what the daemon sends back is kept.
const channelOf = () => {
  const emitter = new EventEmitter();
  const sent: Record<string, unknown>[] = [];
  const channel: BrokerChannel = {
    send: (msg, done) => (sent.push(msg as Record<string, unknown>), done(null)),
    on: (event, fn) => emitter.on(event, fn),
    off: (event, fn) => emitter.off(event, fn),
  };
  let id = 0;
  const ask = async (name: string, op: string, sql?: string, params?: unknown) => {
    const at = ++id;
    emitter.emit('message', { type: 'agentage:db', id: at, name, op, sql, params });
    for (let i = 0; i < 200 && !sent.some((m) => m['id'] === at); i++)
      await new Promise((r) => setTimeout(r, 5));
    return sent.find((m) => m['id'] === at);
  };
  return { channel, emitter, sent, ask };
};

const ownerDir = async () => {
  const dir = await tempDir('agentage-owner-');
  await mkdir(join(dir, 'migrations', 'sqlite', 'notes'), { recursive: true });
  await writeFile(
    join(dir, 'migrations', 'sqlite', 'notes', '001-init.sql'),
    'CREATE TABLE notes (b TEXT);'
  );
  return dir;
};

const targetsOf = async (): Promise<BrokerTargets> => ({
  notes: { owner: 'keeper', name: 'notes', mode: 'own', ownerDir: await ownerDir() },
});

const brokerOf = async (executor: ExecutorOf = inlineExecutor, ok = true, timeoutMs = 2_000) =>
  createBroker({
    configDir: await tempDir('agentage-broker-'),
    timeoutMs,
    executor,
    authorizer: async () => ok,
    node: '24.6.0',
  });

describe('the database broker file place', () => {
  itFile('opens in the folder of the daemon user, and in _global for a global target', async () => {
    const configDir = await tempDir('agentage-broker-');
    const broker = createBroker({
      configDir,
      timeoutMs: 2_000,
      executor: inlineExecutor,
      authorizer: async () => true,
      user: () => 'u_a',
    });
    const c = channelOf();
    const dir = await ownerDir();
    const notes = { owner: 'keeper', name: 'notes', mode: 'own' as const, ownerDir: dir };
    broker.attach('keeper', { notes, shared: { ...notes, global: true } }, c.channel);
    await c.ask('notes', 'all', 'SELECT 1');
    await c.ask('shared', 'all', 'SELECT 1');
    expect(await readdir(join(configDir, 'data', 'u_a', 'keeper', 'sqlite', 'notes'))).toContain(
      'db.sqlite'
    );
    expect(
      await readdir(join(configDir, 'data', '_global', 'keeper', 'sqlite', 'notes'))
    ).toContain('db.sqlite');
    await broker.close();
  });
});

describe('the database broker, as the data service', () => {
  itFile('opens an own database as write with the file cap', async () => {
    const seen: OpenDatabaseInput[] = [];
    const broker = await brokerOf((input) => (seen.push(input), inlineExecutor(input)));
    const c = channelOf();
    broker.attach('keeper', await targetsOf(), c.channel);
    expect(await c.ask('notes', 'run', 'CREATE TABLE x (a)')).toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect(await c.ask('notes', 'run', 'INSERT INTO notes VALUES (1)')).toMatchObject({
      ok: true,
    });
    expect(seen[0]).toMatchObject({ mode: 'write', maxBytes: DAEMON_FILE_BYTES });
    await broker.close();
  });

  it('answers NOT_ALLOWED to the SQL of a git database: the child runs git in its folder', async () => {
    const broker = await brokerOf();
    const c = channelOf();
    const { notes } = await targetsOf();
    broker.attach('keeper', { vaults: { ...notes!, name: 'vaults', type: 'git' } }, c.channel);
    expect(await c.ask('vaults', 'all', 'SELECT 1')).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
      message: 'database vaults: git has no SQL, use git',
    });
    await broker.close();
  });

  it('serves a local postgres database in the folder of the daemon user, under the rule', async () => {
    const configDir = await tempDir('agentage-broker-');
    const broker = createBroker({
      configDir,
      timeoutMs: 10_000,
      executor: inlineExecutor,
      authorizer: async () => true,
      user: () => 'u_a',
    });
    const dir = await ownerDir();
    await mkdir(join(dir, 'migrations', 'postgres', 'notes'), { recursive: true });
    await writeFile(
      join(dir, 'migrations', 'postgres', 'notes', '001-init.sql'),
      'CREATE TABLE notes (b TEXT);'
    );
    const c = channelOf();
    const pg = {
      owner: 'keeper',
      name: 'notes',
      mode: 'own' as const,
      ownerDir: dir,
      type: 'postgres' as const,
    };
    broker.attach('keeper', { pg }, c.channel);
    expect(await c.ask('pg', 'run', 'INSERT INTO notes (b) VALUES ($1)', ['x'])).toMatchObject({
      ok: true,
    });
    expect(await c.ask('pg', 'all', 'SELECT owner, b FROM notes')).toMatchObject({
      ok: true,
      value: [{ owner: 'u_a', b: 'x' }],
    });
    expect(await c.ask('pg', 'run', 'CREATE TABLE evil (i INT)')).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
    });
    expect(await readdir(join(configDir, 'data', 'u_a', 'keeper', 'postgres', 'notes'))).toContain(
      'PG_VERSION'
    );
    await broker.close();
  });
});

describe('the database broker', () => {
  itFile('runs the calls of a declared database on the handle of the attached child', async () => {
    const broker = await brokerOf();
    const c = channelOf();
    const detach = broker.attach('keeper', await targetsOf(), c.channel);
    expect(await c.ask('notes', 'run', 'INSERT INTO notes VALUES (?)', ['x'])).toMatchObject({
      ok: true,
      value: { changes: 1 },
    });
    expect(await c.ask('notes', 'all', 'SELECT b FROM notes')).toMatchObject({
      value: [{ b: 'x' }],
    });
    expect(await c.ask('notes', 'all')).toMatchObject({ ok: false, code: 'BAD_SQL' });
    expect(await c.ask('other', 'all', 'SELECT 1')).toMatchObject({
      ok: false,
      code: 'UNDECLARED',
    });
    expect(await c.ask('constructor', 'all', 'SELECT 1')).toMatchObject({ code: 'UNDECLARED' });
    await detach();
    await broker.close();
  });

  it('ignores another message; a call that does not parse gets BAD_SQL when its id does', async () => {
    const broker = await brokerOf();
    const c = channelOf();
    broker.attach('keeper', await targetsOf(), c.channel);
    c.emitter.emit('message', { type: 'ready', port: 1 });
    c.emitter.emit('message', { type: 'agentage:db', id: -1, name: 'notes', op: 'drop' });
    c.emitter.emit('message', null);
    expect(c.sent).toEqual([]);
    c.emitter.emit('message', { type: 'agentage:db', id: 5, name: 'notes', op: 'drop' });
    expect(c.sent).toEqual([expect.objectContaining({ id: 5, ok: false, code: 'BAD_SQL' })]);
  });

  it('refuses every call when the daemon has no authorizer, naming the Node it needs', async () => {
    const c = channelOf();
    (await brokerOf(inlineExecutor, false)).attach('keeper', await targetsOf(), c.channel);
    const got = await c.ask('notes', 'all', 'SELECT 1');
    expect(got).toMatchObject({ ok: false, code: 'NO_AUTHORIZER' });
    expect(got?.['message']).toContain('Node 24.6.0');
  });

  it('answers TIMEOUT and closes the handle of a call past the limit', async () => {
    let closed = 0;
    const stuck: ExecutorOf = () => ({
      call: () => new Promise(() => undefined),
      close: async () => void closed++,
    });
    const c = channelOf();
    (await brokerOf(stuck, true, 20)).attach('keeper', await targetsOf(), c.channel);
    expect(await c.ask('notes', 'all', 'SELECT 1')).toMatchObject({ ok: false, code: 'TIMEOUT' });
    expect(closed).toBe(1);
  });

  itFile(
    'closes the handles of a removed owner and opens none until it attaches again',
    async () => {
      let closed = 0;
      const counted: ExecutorOf = (input) => {
        const real = inlineExecutor(input);
        return { call: real.call, close: async () => (closed++, real.close()) };
      };
      const broker = await brokerOf(counted);
      const c = channelOf();
      const targets = await targetsOf();
      broker.attach('reader', targets, c.channel);
      await c.ask('notes', 'all', 'SELECT 1');
      await broker.closeOwner('keeper');
      expect(closed).toBe(1);
      expect(await c.ask('notes', 'all', 'SELECT 1')).toMatchObject({ code: 'UNAVAILABLE' });
      broker.attach('keeper', targets, channelOf().channel);
      expect(await c.ask('notes', 'all', 'SELECT 1')).toMatchObject({ ok: true });
      await broker.close();
      expect(closed).toBe(2);
    }
  );

  it('refuses a call over the byte or param cap with TOO_LARGE, and the calls past the cap in flight with BUSY', async () => {
    const stuck: ExecutorOf = () => ({
      call: () => new Promise(() => undefined),
      close: async () => undefined,
    });
    const c = channelOf();
    (await brokerOf(stuck)).attach('keeper', await targetsOf(), c.channel);
    const big = 'x'.repeat(REQUEST_CAPS.maxBytes + 1);
    expect(await c.ask('notes', 'all', 'SELECT ?', [big])).toMatchObject({ code: 'TOO_LARGE' });
    const many = Array.from({ length: REQUEST_CAPS.maxParams + 1 }, () => 1);
    expect(await c.ask('notes', 'all', 'SELECT 1', many)).toMatchObject({ code: 'TOO_LARGE' });
    for (let i = 0; i < REQUEST_CAPS.maxInFlight; i++)
      c.emitter.emit('message', {
        type: 'agentage:db',
        id: 100 + i,
        name: 'notes',
        op: 'all',
        sql: 'SELECT 1',
      });
    expect(await c.ask('notes', 'all', 'SELECT 1')).toMatchObject({ ok: false, code: 'BUSY' });
  });
});
