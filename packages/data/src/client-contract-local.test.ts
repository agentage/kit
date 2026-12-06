import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Database,
  type DatabaseProvider,
  cloudDatabases,
  parentDatabases,
  processExecutor,
  runAsCaller,
  SharedError,
} from '@agentage/extension/internal';
import { type Broker, createBroker } from '../../apphost/src/db-broker.js';
import { KEYS } from './test-support/fixture.js';
import { as, seed, SQLITE_TESTS, sqlServer, WORKER } from './test-support/sql-server.js';

// One extension test body against the local handle (the daemon's IPC path) and the cloud client.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.25.0' },
  agentage: { id: 'notes', parts: { api: true }, databases: { lite: {} } },
};
const SCHEMA = 'CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT, raw BLOB);\n';
const SUB = 'User-A';
let up: Awaited<ReturnType<typeof sqlServer>>;
let broker: Broker;
const hosts: Record<
  string,
  { db: DatabaseProvider; run: <T>(fn: () => Promise<T>) => Promise<T> }
> = {};

// The child and the daemon broker over one channel pair; advanced IPC is a structured clone.
const channels = () => {
  const [child, daemon] = [new EventEmitter(), new EventEmitter()];
  const to = (at: EventEmitter) => (msg: unknown, done?: (err: Error | null) => void) => (
    at.emit('message', structuredClone(msg)),
    done?.(null),
    true
  );
  const of = (at: EventEmitter, send: ReturnType<typeof to>) => ({
    send,
    on: (e: 'message', fn: (m: unknown) => void) => at.on(e, fn),
    off: (e: 'message', fn: (m: unknown) => void) => at.off(e, fn),
    once: (e: 'disconnect', fn: () => void) => at.once(e, fn),
  });
  return { child: of(child, to(daemon)), daemon: of(daemon, to(child)) };
};

const localHost = async (dir: string) => {
  const migrations = join(dir, 'migrations', 'sqlite', 'lite');
  await mkdir(migrations, { recursive: true });
  await writeFile(join(migrations, '001-t.sql'), SCHEMA);
  const executor = processExecutor(WORKER);
  broker = createBroker({ configDir: dir, timeoutMs: 10_000, executor, user: () => SUB });
  const { child, daemon } = channels();
  broker.attach(
    'notes',
    { lite: { owner: 'notes', name: 'lite', mode: 'own', ownerDir: dir } },
    daemon
  );
  hosts['local'] = { db: parentDatabases(child, { lite: 'own' }), run: (fn) => fn() };
};

const cloudHost = async (dir: string) => {
  up = await sqlServer();
  seed(up.dataDir, SUB);
  const bearer = await as(SUB);
  await writeFile(join(dir, 'key'), KEYS.notes.service);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  const db = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') });
  if (!db) throw new Error('no cloud provider');
  hosts['cloud'] = {
    db,
    run: (fn) => runAsCaller({ sub: SUB, scopes: ['notes:write'] }, fn, bearer),
  };
};

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  const dir = await mkdtemp(join(tmpdir(), 'contract-local-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  await Promise.all([localHost(dir), cloudHost(dir)]);
});
afterAll(async () => (await broker?.close(), await up?.close()));

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (e: unknown) => (e instanceof SharedError ? e.code : String(e))
  );

describe.runIf(SQLITE_TESTS).each(['local', 'cloud'])('ctx.db() on the %s host', (host) => {
  const on = <T>(fn: (db: Database) => Promise<T>) => {
    const h = hosts[host];
    if (!h) throw new Error(`no ${host} host`);
    return h.run(() => fn(h.db('lite')));
  };

  it('creates, writes and reads the same rows', async () => {
    expect(await on((db) => db.run('INSERT INTO t (body) VALUES (?)', ['a1']))).toEqual({
      changes: 1,
      lastInsertRowid: 1,
    });
    await on((db) =>
      db.batch([
        { sql: 'INSERT INTO t (body) VALUES (:b)', params: { b: 'a2' } },
        { sql: 'INSERT INTO t (body) VALUES (?)', params: ['a3'] },
      ])
    );
    expect(await on((db) => db.all('SELECT id, body FROM t ORDER BY id'))).toEqual([
      { id: 1, body: 'a1' },
      { id: 2, body: 'a2' },
      { id: 3, body: 'a3' },
    ]);
    expect(await on((db) => db.get('SELECT body FROM t WHERE id = 9'))).toBeUndefined();
    expect(await on(async (db) => db.mode)).toBe('own');
  });

  it('a blob and an integer above 2^53 give the same answers', async () => {
    const bytes = new Uint8Array([0, 1, 255]);
    const big = 2n ** 53n + 1n;
    await on((db) => db.run('INSERT INTO t (id, raw) VALUES (10, ?)', [bytes]));
    expect(await on((db) => db.get('SELECT raw FROM t WHERE id = 10'))).toEqual({ raw: bytes });
    const text = await on((db) => db.get('SELECT CAST(? AS TEXT) AS big', [big]));
    expect(text).toEqual({ big: '9007199254740993' });
    expect(await codeOf(on((db) => db.get('SELECT ? AS big', [big])))).toBe('BAD_SQL');
  });

  it('refuses the same statements with the same codes', async () => {
    const bomb = 'SELECT randomblob(4e8), randomblob(4e8), randomblob(4e8)';
    expect(await codeOf(on((db) => db.run(`ATTACH DATABASE 'x.db' AS o`)))).toBe('NOT_ALLOWED');
    expect(await codeOf(on((db) => db.run('BEGIN')))).toBe('NO_TRANSACTION');
    expect(await codeOf(on((db) => db.run('PRAGMA journal_mode = DELETE')))).toBe('NOT_ALLOWED');
    expect(await codeOf(on((db) => db.run('CREATE TABLE u (a)')))).toBe('NOT_ALLOWED');
    expect(await codeOf(on((db) => db.run('DROP TABLE t')))).toBe('NOT_ALLOWED');
    expect(await codeOf(on((db) => db.get(bomb)))).toBe('TOO_LARGE');
    expect(await codeOf(on((db) => db.run('SELECT ?', Array(1000).fill(1))))).toBe('TOO_LARGE');
    expect(await codeOf(on((db) => db.run('SELEKT 1')))).toBe('BAD_SQL');
  });
});
