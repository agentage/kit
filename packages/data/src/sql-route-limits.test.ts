import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { type SqlitePool } from './sqlite-pool.js';
import { KEYS } from './test-support/fixture.js';
import {
  as,
  migrationDir,
  seed,
  SQLITE_TESTS,
  sqlOn,
  sqlServer,
} from './test-support/sql-server.js';

const FILE_BYTES = 64 * 1024;
let [server, pool, dataDir, stop] = [{} as TestServer, {} as SqlitePool, '', async () => {}];
const sql = sqlOn(() => server);
const COLUMNS = { op: 'all', sql: 'SELECT 1' };

beforeAll(async () => {
  const up = await sqlServer({
    pool: { rssBytes: 120 * 2 ** 20 },
    config: (c) => ({ ...c, sqlite: { ...c.sqlite, fileBytes: FILE_BYTES } }),
  });
  [server, pool, dataDir, stop] = [up.server, up.pool, up.dataDir, up.close];
  seed(dataDir, 'user-1');
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('the SQLite limits of the data service', () => {
  it('VACUUM INTO, a PRAGMA and CREATE TEMP TABLE are refused for a read and a write token', async () => {
    const out = join(dataDir, 'copy.sqlite');
    const cases = [`VACUUM INTO '${out}'`, 'PRAGMA user_version = 7', 'CREATE TEMP TABLE x (y)'];
    const codes = [];
    for (const text of cases) {
      codes.push(
        (await sql(await as('user-1', 'read'), 'lite', { op: 'all', sql: text })).error.code
      );
      codes.push((await sql(await as('user-1'), 'lite', { op: 'run', sql: text })).error.code);
    }
    expect(codes).toEqual(Array(6).fill('NOT_ALLOWED'));
    expect(existsSync(out)).toBe(false);
  });

  it('a blob over 1 MiB is TOO_LARGE at once, not gigabytes of memory', async () => {
    const bomb = 'SELECT randomblob(4e8), randomblob(4e8), randomblob(4e8)';
    const started = Date.now();
    const reply = await sql(await as('user-1'), 'lite', { op: 'get', sql: bomb });
    expect([reply.status, reply.error.code, reply.error.message]).toEqual([
      413,
      'TOO_LARGE',
      'string or blob too big',
    ]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('an insert past the file size limit is QUOTA; the data before it stays', async () => {
    const insert = { op: 'run', sql: 'INSERT INTO t (body) VALUES (?)', params: ['kept'] };
    expect((await sql(await as('user-1'), 'lite', insert)).status).toBe(200);
    const big = {
      op: 'run',
      sql: 'INSERT INTO t (raw) VALUES (randomblob(?))',
      params: [FILE_BYTES],
    };
    const over = await sql(await as('user-1'), 'lite', big);
    expect([over.status, over.error.code]).toEqual([413, 'QUOTA']);
    const read = { op: 'all', sql: 'SELECT body FROM t' };
    expect((await sql(await as('user-1', 'read'), 'lite', read)).data).toEqual([{ body: 'kept' }]);
  });

  it('a migration is bound by the file size limit too', async () => {
    const dir = migrationDir(dataDir, 'tasks');
    mkdirSync(dir, { recursive: true });
    const grow = 'CREATE TABLE b (x); INSERT INTO b VALUES (randomblob(70000));';
    writeFileSync(join(dir, '001-grow.sql'), grow);
    const reply = await sql(await as('user-5', 'write', 'tasks'), 'lite', COLUMNS, {}, KEYS.tasks);
    expect([reply.status, reply.error.code]).toEqual([413, 'QUOTA']);
  });

  it('a value over 1 MiB in the request is TOO_LARGE before SQLite, and 17 columns are refused', async () => {
    const big = {
      op: 'run',
      sql: 'INSERT INTO t (body) VALUES (?)',
      params: ['x'.repeat(2 ** 20 + 1)],
    };
    const reply = await sql(await as('user-1'), 'lite', big);
    expect([reply.status, reply.error.code]).toEqual([413, 'TOO_LARGE']);
    const columns = Array.from({ length: 17 }, (_, i) => `${i} AS c${i}`).join(', ');
    const wide = await sql(await as('user-1'), 'lite', { op: 'get', sql: `SELECT ${columns}` });
    expect(wide.error.message).toContain('too many columns');
  });

  it('the memory watch: 16 columns of 1 MiB group_concat pass the limit, the worker is stopped', async () => {
    const before = pool.size();
    const one = `(SELECT group_concat(hex(randomblob(${2 ** 18 - 8})), '') FROM (WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r WHERE n<2) SELECT n FROM r))`;
    const columns = Array(16).fill(one).join(', ');
    const reply = await sql(await as('user-1'), 'lite', { op: 'get', sql: `SELECT ${columns}` });
    expect([reply.status, reply.error.code]).toEqual([413, 'TOO_LARGE']);
    expect(reply.error.message).toContain('used too much memory');
    // The pool counts a process until it has exited.
    for (let i = 0; i < 50 && pool.size() >= before; i++) await sleep(100);
    expect(pool.size()).toBe(before - 1);
  });

  it('a normal reply of 12 MiB (12 values of 1 MiB) still works, and the worker stays', async () => {
    const one = 'hex(randomblob(524287))';
    const columns = Array.from({ length: 12 }, (_, i) => `${one} AS c${i}`).join(', ');
    const reply = await sql(await as('user-1'), 'lite', { op: 'get', sql: `SELECT ${columns}` });
    expect(reply.status).toBe(200);
    expect(JSON.stringify(reply.data).length).toBeGreaterThan(12 * 1024 * 1024 - 1000);
    expect(pool.size()).toBeGreaterThan(0);
  });
});
