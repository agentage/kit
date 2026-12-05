import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExecutorOf } from '@agentage/extension/internal';
import { type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { type SqlitePool } from './sqlite-pool.js';
import {
  as,
  migrationDir,
  seed,
  SQLITE_TESTS,
  sqlOn,
  sqlServer,
  worker,
} from './test-support/sql-server.js';

let [server, pool, dataDir, closes, stop] = [
  {} as TestServer,
  {} as SqlitePool,
  '',
  0,
  async () => {},
];
const counted: ExecutorOf = (input) => {
  const one = worker(input);
  return { call: one.call, close: () => (closes++, one.close()) };
};
const sql = sqlOn(() => server);
const ALL = { op: 'all', sql: 'SELECT body, raw FROM t' };
const INSERT = { op: 'run', sql: 'INSERT INTO t (body, raw) VALUES (?, ?)' };

beforeAll(async () => {
  const up = await sqlServer({ pool: { executor: counted, maxProcs: 2, callMs: 3000 } });
  [server, pool, dataDir, stop] = [up.server, up.pool, up.dataDir, up.close];
  for (const ext of ['notes', 'tasks']) {
    mkdirSync(migrationDir(dataDir, ext), { recursive: true });
    writeFileSync(join(migrationDir(dataDir, ext), '001-init.sql'), 'CREATE TABLE planted (x);');
  }
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('POST /v1/db/:name/sql on sqlite', () => {
  it('D17: a name with a path in it is BAD_NAME, a sub with / is 403, and no file opens', async () => {
    for (const name of ['..%2f..%2fx', '%2e%2e%2fx', '_global', '.x', 'a%2fb'])
      expect((await sql(await as('user-1'), name, ALL)).error.code).toBe('BAD_NAME');
    expect((await sql(await as('a/b'), 'lite', ALL)).status).toBe(403);
    expect(readdirSync(dataDir)).toEqual(['_migrations']);
  });

  it('migration files in <dataDir>/_migrations are never run at open', async () => {
    const planted = { op: 'all', sql: 'SELECT * FROM planted' };
    expect((await sql(await as('user-9'), 'lite', planted)).error.code).toBe('BAD_SQL');
    const version = { op: 'get', sql: 'SELECT count(*) AS n FROM sqlite_schema' };
    expect((await sql(await as('user-9', 'read'), 'lite', version)).data).toEqual({ n: 0 });
  });

  it('user A writes, user B reads the same name and sees nothing: two files, folders 0700', async () => {
    for (const sub of ['user-1', 'user-2']) seed(dataDir, sub);
    const params = ['hello', { $bytes: 'AQI=' }];
    const wrote = await sql(await as('user-1'), 'lite', { ...INSERT, params });
    expect(wrote.data).toEqual({ changes: 1, lastInsertRowid: 1 });
    expect((await sql(await as('user-1', 'read'), 'lite', ALL)).data).toEqual([
      { body: 'hello', raw: { $bytes: 'AQI=' } },
    ]);
    expect((await sql(await as('user-2'), 'lite', ALL)).data).toEqual([]);
    const get = { op: 'get', sql: 'SELECT * FROM t' };
    expect((await sql(await as('user-2'), 'lite', get)).data).toBeNull();
    for (const sub of ['user-1', 'user-2'])
      expect(existsSync(join(dataDir, sub, 'notes', 'sqlite', 'lite', 'db.sqlite'))).toBe(true);
    for (const dir of ['user-1', 'user-1/notes', 'user-1/notes/sqlite/lite'])
      expect(statSync(join(dataDir, dir)).mode & 0o777).toBe(0o700);
  });

  it('extension X never opens a database of Y; global, postgres and unknown names are UNDECLARED', async () => {
    seed(dataDir, 'user-1', 'tasks');
    const tasks = await as('user-1', 'write', 'tasks');
    expect((await sql(tasks, 'notes.lite', ALL, {}, KEYS.tasks)).error.code).toBe('UNDECLARED');
    expect((await sql(tasks, 'lite', ALL, {}, KEYS.tasks)).data).toEqual([]);
    expect((await sql(await as('user-1'), 'lite', ALL, {}, KEYS.tasks)).status).toBe(403);
    for (const name of ['glob', 'pg', 'constructor', 'nope'])
      expect((await sql(await as('user-1'), name, ALL)).error.code).toBe('UNDECLARED');
  });

  it('a read token cannot write: run and batch are 403, a write in all is READ_ONLY', async () => {
    const read = await as('user-1', 'read');
    expect((await sql(read, 'lite', { ...INSERT, params: ['x', null] })).status).toBe(403);
    expect((await sql(read, 'lite', { op: 'batch', steps: [] })).status).toBe(403);
    const sneak = { op: 'all', sql: "INSERT INTO t (body) VALUES ('x') RETURNING id" };
    expect((await sql(read, 'lite', sneak)).error.code).toBe('READ_ONLY');
    const steps = [{ sql: 'DELETE FROM t WHERE body = ?', params: ['none'] }];
    expect((await sql(await as('user-1'), 'lite', { op: 'batch', steps })).status).toBe(200);
  });

  it('D18: ATTACH and load_extension are refused; the system and admin doors are closed', async () => {
    const other = join(dataDir, 'user-2', 'notes', 'sqlite', 'lite', 'db.sqlite');
    const attach = { op: 'run', sql: `ATTACH DATABASE '${other}' AS o` };
    expect((await sql(await as('user-1'), 'lite', attach)).error.code).toBe('NOT_ALLOWED');
    const load = { op: 'get', sql: "SELECT load_extension('x')" };
    expect((await sql(await as('user-1'), 'lite', load)).error.code).toBe('NOT_ALLOWED');
    for (const door of ['x-agentage-for-user', 'x-agentage-admin-reason'])
      expect((await sql(await as('user-1'), 'lite', ALL, { [door]: 'user-2' })).status).toBe(403);
  });

  it('a call over its time kills the worker; the next call opens the file again', async () => {
    const forever =
      'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c';
    const late = await sql(await as('user-1'), 'lite', { op: 'get', sql: forever });
    expect([late.status, late.error.message]).toEqual([
      503,
      'no answer in 3000 ms; the call was stopped',
    ]);
    expect((await sql(await as('user-1'), 'lite', ALL)).data).toHaveLength(1);
  });

  it('the LRU closes the least recently used handle; the data is there on reopen', async () => {
    for (const sub of ['user-3', 'user-4']) seed(dataDir, sub);
    const before = closes;
    for (const sub of ['user-3', 'user-4', 'user-1']) {
      await sql(await as(sub), 'lite', ALL);
      expect(pool.size()).toBe(2);
    }
    expect(closes - before).toBe(3);
    expect((await sql(await as('user-1'), 'lite', ALL)).data).toHaveLength(1);
  });
});
