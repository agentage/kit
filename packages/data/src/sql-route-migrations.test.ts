import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { as, migrationDir, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

let [server, dataDir, stop] = [{} as TestServer, '', async () => {}];
const sql = sqlOn(() => server);
const SCHEMA = { op: 'all', sql: "SELECT name FROM sqlite_schema WHERE type = 'table'" };
const VICTIM = '/tmp/agentage-data-test-victim';

// The files of the migrate route (a later PR) are planted where it will store them.
const plant = (files: Record<string, string>, ext = 'notes') => {
  const dir = migrationDir(dataDir, ext);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
};

beforeAll(async () => {
  const up = await sqlServer();
  [server, dataDir, stop] = [up.server, up.dataDir, up.close];
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('migrations at the open of a user file', () => {
  it('pending migrations run at the open of a read and of a write token, in order', async () => {
    plant({ '001-a.sql': 'CREATE TABLE a (x);', '002-b.sql': 'CREATE TABLE b (x);' });
    for (const [user, verb] of [
      ['user-1', 'read'],
      ['user-2', 'write'],
    ] as const) {
      const reply = await sql(await as(user, verb), 'lite', SCHEMA);
      expect(reply.data).toEqual([{ name: 'a' }, { name: 'b' }]);
    }
  });

  it('D18: ATTACH, a ledger pragma, a size pragma and COMMIT in a migration are refused', async () => {
    const hostile = [
      `ATTACH DATABASE '${VICTIM}' AS o;`,
      'PRAGMA user_version = 99;',
      'PRAGMA max_page_count = 99999999;',
      "SELECT load_extension('x');",
      'COMMIT; CREATE TABLE late (x);',
    ];
    for (const [at, text] of hostile.entries()) {
      plant({ '001-hostile.sql': `CREATE TABLE half (x); ${text}` }, 'tasks');
      const user = `user-h${at}`;
      const reply = await sql(await as(user, 'write', 'tasks'), 'lite', SCHEMA, {}, KEYS.tasks);
      expect([reply.status, reply.error.code, text]).toEqual([403, 'NOT_ALLOWED', text]);
      expect(reply.error.message).toContain('001-hostile.sql');
      const file = join(dataDir, user, 'tasks', 'sqlite', 'lite', 'db.sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      expect(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get()).toEqual({ n: 0 });
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 0 });
      db.close();
    }
    expect(existsSync(VICTIM)).toBe(false);
  });

  it('fts5, fts4 and rtree tables of a migration answer INSERT, MATCH and SELECT', async () => {
    const [f5, f4, rt] = ['USING fts5(a)', 'USING fts4(a)', 'USING rtree(id, x0, x1)'];
    const text = `CREATE VIRTUAL TABLE f5 ${f5}; CREATE VIRTUAL TABLE f4 ${f4};`;
    plant({ '001-v.sql': text, '002-r.sql': `CREATE VIRTUAL TABLE rt ${rt};` }, 'tasks');
    const [write, read] = [
      await as('user-v', 'write', 'tasks'),
      await as('user-v', 'read', 'tasks'),
    ];
    const call = (auth: string, op: string, text: string) =>
      sql(auth, 'lite', { op, sql: text }, {}, KEYS.tasks);
    for (const table of ['f5', 'f4']) {
      expect(
        (await call(write, 'run', `INSERT INTO ${table} (a) VALUES ('hello world')`)).status
      ).toBe(200);
      for (const auth of [write, read])
        expect(
          (await call(auth, 'all', `SELECT a FROM ${table} WHERE ${table} MATCH 'hello'`)).data
        ).toEqual([{ a: 'hello world' }]);
      expect((await call(read, 'all', `SELECT count(*) AS n FROM ${table}`)).data).toEqual([
        { n: 1 },
      ]);
    }
    expect((await call(write, 'run', 'INSERT INTO rt VALUES (1, 0, 5)')).status).toBe(200);
    expect((await call(read, 'all', 'SELECT id FROM rt WHERE x0 <= 2')).data).toEqual([{ id: 1 }]);
    expect((await call(write, 'all', 'PRAGMA data_version = 3')).error.code).toBe('NOT_ALLOWED');
  });

  it('a read or a write token never changes the schema; a read token cannot write', async () => {
    const [read, write] = [await as('user-1', 'read'), await as('user-1')];
    for (const auth of [read, write]) {
      const create = await sql(auth, 'lite', { op: 'all', sql: 'CREATE TABLE s (x)' });
      expect(create.error.code).toBe('NOT_ALLOWED');
    }
    const insert = { op: 'run', sql: 'INSERT INTO a (x) VALUES (1)' };
    expect([
      (await sql(read, 'lite', insert)).status,
      (await sql(write, 'lite', insert)).status,
    ]).toEqual([403, 200]);
  });
});
