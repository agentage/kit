import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExecutorOf, processExecutor, startOn } from '@agentage/extension/internal';
import { type TestServer } from '@agentage/extension/internal';
import { dataApp, dataLog } from './app.js';
import { configFromEnv } from './config.js';
import { parseDataFile } from './data-file.js';
import { loadKeys, SERVICE_HEADER } from './keys.js';
import { createSqlitePool, type SqlitePool } from './sqlite-pool.js';
import { DATA_FILE, fixtureDir, KEYS } from './test-support/fixture.js';
import { keys, token } from './test-support/tokens.js';

// setAuthorizer is in node:sqlite from Node 24.10; CI's Node 24 leg must run these, never skip.
const REQUIRED = process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1';
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const AUTHORIZER = major > 24 || (major === 24 && minor >= 10);
const WORKER = fileURLToPath(
  new URL('../../extension/dist/database/db-worker.js', import.meta.url)
);

let [server, pool, dataDir, closes] = [{} as TestServer, {} as SqlitePool, '', 0];
const counted: ExecutorOf = (input) => {
  const one = processExecutor(WORKER)(input);
  return { call: one.call, close: () => (closes++, one.close()) };
};

const plant = (ext: string) => {
  const dir = join(dataDir, '_migrations', ext, 'migrations', 'sqlite', 'lite');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '001-init.sql'),
    'CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT, raw BLOB);'
  );
};

type Reply = { status: number; data: unknown; error: { code: string; message: string } };
const sql = async (auth: string, name: string, body: unknown, more = {}, key = KEYS.notes) => {
  const headers = { 'content-type': 'application/json', [SERVICE_HEADER]: key.service };
  const init = { method: 'POST', body: JSON.stringify(body), headers: { ...headers, ...more } };
  const res = await server.fetch(`/v1/db/${name}/sql`, {
    ...init,
    headers: { ...init.headers, authorization: auth },
  });
  return { status: res.status, ...((await res.json()) as Omit<Reply, 'status'>) };
};
const as = (sub: string, verb = 'write', ext = 'notes') => token({ sub, scope: `${ext}:${verb}` });
const ALL = { op: 'all', sql: 'SELECT body, raw FROM t' };
const INSERT = { op: 'run', sql: 'INSERT INTO t (body, raw) VALUES (?, ?)' };

beforeAll(async () => {
  const config = configFromEnv(fixtureDir().env);
  dataDir = config.dataDir;
  for (const ext of ['notes', 'tasks']) plant(ext);
  const file = parseDataFile(JSON.stringify(DATA_FILE), 'data.json');
  const ring = await loadKeys(file, config);
  pool = createSqlitePool({ executor: counted, maxOpen: 2, callMs: 3000 });
  server = await startOn(dataApp({ config, file, ring, log: dataLog('0.1.0') }, { keys, pool }));
});
afterAll(async () => {
  await server.close();
  await pool.close();
});

describe.runIf(AUTHORIZER || REQUIRED)('POST /v1/db/:name/sql on sqlite', () => {
  it('D17: a name with a path in it is BAD_NAME, a sub with / is 403, and no file opens', async () => {
    for (const name of ['..%2f..%2fx', '%2e%2e%2fx', '_global', '.x', 'a%2fb'])
      expect((await sql(await as('user-1'), name, ALL)).error.code).toBe('BAD_NAME');
    expect((await sql(await as('a/b'), 'lite', ALL)).status).toBe(403);
    expect(readdirSync(dataDir)).toEqual(['_migrations']);
  });

  it('user A writes, user B reads the same name and sees nothing: two files, folders 0700', async () => {
    const params = ['hello', { $bytes: 'AQI=' }];
    const wrote = await sql(await as('user-1'), 'lite', { ...INSERT, params });
    expect(wrote.data).toEqual({ changes: 1, lastInsertRowid: 1 });
    expect((await sql(await as('user-1', 'read'), 'lite', ALL)).data).toEqual([
      { body: 'hello', raw: { $bytes: 'AQI=' } },
    ]);
    expect((await sql(await as('user-2'), 'lite', ALL)).data).toEqual([]);
    expect(
      (await sql(await as('user-2'), 'lite', { op: 'get', sql: 'SELECT * FROM t' })).data
    ).toBeNull();
    for (const sub of ['user-1', 'user-2'])
      expect(existsSync(join(dataDir, sub, 'notes', 'sqlite', 'lite', 'db.sqlite'))).toBe(true);
    for (const dir of ['user-1', 'user-1/notes', 'user-1/notes/sqlite/lite'])
      expect(statSync(join(dataDir, dir)).mode & 0o777).toBe(0o700);
  });

  it('extension X never opens a database of Y; global, postgres and unknown names are UNDECLARED', async () => {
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
    const before = closes;
    for (const sub of ['user-3', 'user-4', 'user-1']) {
      await sql(await as(sub), 'lite', ALL);
      expect(pool.size()).toBe(2);
    }
    expect(closes - before).toBe(3);
    expect((await sql(await as('user-1'), 'lite', ALL)).data).toHaveLength(1);
  });
});
