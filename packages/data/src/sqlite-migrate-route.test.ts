import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import {
  as,
  migrateOn,
  migrationDir,
  SQLITE_TESTS,
  sqlOn,
  sqlServer,
} from './test-support/sql-server.js';

let [server, dataDir, stop] = [{} as TestServer, '', async () => {}];
const sql = sqlOn(() => server);
const migrate = migrateOn(() => server);
const file = (n: number, text: string) => ({ name: `00${n}-t${n}.sql`, sql: text });
const ONE = file(1, 'CREATE TABLE t1 (id INTEGER PRIMARY KEY);');
const TWO = file(2, 'CREATE TABLE t2 (id INTEGER PRIMARY KEY);');
const TABLES = { op: 'all', sql: "SELECT name FROM sqlite_schema WHERE type = 'table'" };
const namesOf = async (auth: string, key = KEYS.notes) =>
  ((await sql(auth, 'lite', TABLES, {}, key)).data as { name: string }[]).map((r) => r.name);
const code = (r: { status: number; error: { code: string } }) => [r.status, r.error.code];

beforeAll(async () => {
  const up = await sqlServer();
  [server, dataDir, stop] = [up.server, up.dataDir, up.close];
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('POST /v1/migrate/:name keys and names', () => {
  it('takes only the migrate key of the extension that declares the database', async () => {
    const body = { files: [ONE] };
    const bearer = { 'content-type': 'application/json', authorization: await as('user-1') };
    const user = { method: 'POST', body: JSON.stringify(body), headers: bearer };
    expect((await migrate('lite', body, 'f'.repeat(64))).status).toBe(401);
    expect((await migrate('lite', body, KEYS.notes.service)).status).toBe(401);
    expect((await server.fetch('/v1/migrate/lite', user)).status).toBe(401);
    // tasks holds a migrate key, but notes.glob is not its own database.
    expect(code(await migrate('glob', body, KEYS.tasks.migrate))).toEqual([404, 'UNDECLARED']);
    for (const name of ['pg', 'nope', 'tasks.lite', 'constructor', 'A'])
      expect((await migrate(name, body)).status, name).toBeGreaterThan(399);
    expect(existsSync(join(dataDir, '_migrations'))).toBe(false);
  });
});

describe.runIf(SQLITE_TESTS)('store, keep, refuse', () => {
  it('stores the files 0600 in a 0700 folder; the same set again changes nothing', async () => {
    const done = await migrate('lite', { files: [ONE] });
    expect([done.status, done.data]).toEqual([
      200,
      { stored: ['001-t1.sql'], unchanged: [], version: 1 },
    ]);
    const dir = migrationDir(dataDir, 'notes');
    expect(readFileSync(join(dir, '001-t1.sql'), 'utf8')).toBe(ONE.sql);
    expect([statSync(dir).mode & 0o777, statSync(join(dir, '001-t1.sql')).mode & 0o777]).toEqual([
      0o700, 0o600,
    ]);
    const again = await migrate('lite', { files: [ONE] });
    expect(again.data).toEqual({ stored: [], unchanged: ['001-t1.sql'], version: 1 });
  });

  it('a user with an open handle sees a migration that arrives later, and a new user too', async () => {
    const a = await as('user-a');
    expect(await namesOf(a)).toEqual(['t1']);
    const added = await migrate('lite', { files: [ONE, TWO] });
    expect(added.data).toEqual({ stored: ['002-t2.sql'], unchanged: ['001-t1.sql'], version: 2 });
    expect(await namesOf(a)).toEqual(['t1', 't2']);
    expect(await namesOf(await as('user-b', 'read'))).toEqual(['t1', 't2']);
  });

  it('refuses a changed, removed or out of order file with 409 and stores nothing', async () => {
    const dir = migrationDir(dataDir, 'notes');
    const evil = file(1, 'CREATE TABLE evil (x);');
    const early = [ONE, { name: '001-zzz.sql', sql: 'SELECT 1;' }, TWO];
    expect(code(await migrate('lite', { files: early }))).toEqual([409, 'MIGRATION_CHANGED']);
    expect(code(await migrate('lite', { files: [evil, TWO] }))).toEqual([409, 'MIGRATION_CHANGED']);
    expect(readdirSync(dir)).toEqual(['001-t1.sql', '002-t2.sql']);
    expect(readFileSync(join(dir, '001-t1.sql'), 'utf8')).toBe(ONE.sql);
  });
});

describe.runIf(SQLITE_TESTS)('name and size attacks store nothing', () => {
  const ok = 'SELECT 1;';
  const many = (n: number, text = ok) =>
    Array.from({ length: n }, (_, i) => ({
      name: `${String(i).padStart(3, '0')}-t.sql`,
      sql: text,
    }));
  const named = (name: string) => ({ files: [{ name, sql: ok }] });

  it('refuses bad names, extra keys, bad text and bad bodies with 400', async () => {
    const bad: unknown[] = [
      { files: [] },
      { other: 1 },
      named('../001-x.sql'),
      named('001-x.sql.sql'),
      named('001-X.sql'),
      named('1-x.sql'),
      named(`001-${'a'.repeat(65)}.sql`),
      { files: [{ name: '001-x.sql', sql: ok, extra: 1 }] },
      { files: [{ name: '001-x.sql', sql: 'SELECT 1;\0' }] },
      { files: [file(2, ok), file(1, ok)] },
      '[1]',
      '{"files":[{"name":"001-x.sql","sql":"\\ud800"}]}',
    ];
    for (const body of bad)
      expect((await migrate('lite', body, KEYS.tasks.migrate)).status).toBe(400);
    expect(existsSync(migrationDir(dataDir, 'tasks'))).toBe(false);
  });

  it('refuses a file over 1 MiB, over 500 files, over the total and over the body with 413', async () => {
    const big = (n: number) => ({ files: [file(1, `-- ${'x'.repeat(n)}`)] });
    const sets = [
      big(1024 * 1024),
      { files: many(501) },
      { files: many(5, `-- ${'x'.repeat(1024 * 1024 - 8)}`) },
      big(8 * 1024 * 1024),
    ];
    const got = [];
    for (const body of sets) got.push(code(await migrate('lite', body, KEYS.tasks.migrate)));
    expect(got).toEqual(Array(4).fill([413, 'TOO_LARGE']));
    expect(existsSync(migrationDir(dataDir, 'tasks'))).toBe(false);
  });
});

describe.runIf(SQLITE_TESTS)('early validation and the folder', () => {
  const stray = () =>
    readdirSync(join(dataDir, '_migrations', 'tasks')).filter((n) => n !== 'lite');
  const tasks = (files: unknown[]) => migrate('lite', { files }, KEYS.tasks.migrate);

  it('D18: a migration with ATTACH, a ledger pragma or COMMIT is refused at the route', async () => {
    const hostile = [
      "ATTACH DATABASE '/tmp/agentage-data-test-victim' AS o;",
      'PRAGMA user_version = 99;',
      'COMMIT; CREATE TABLE late (x);',
    ];
    for (const text of hostile) {
      const res = await tasks([file(1, `CREATE TABLE half (x); ${text}`)]);
      expect(code(res), text).toEqual([403, 'NOT_ALLOWED']);
      expect(res.error.message).toContain('001-t1.sql');
    }
    expect(readdirSync(join(dataDir, '_migrations', 'tasks', 'lite'))).toEqual([]);
  });

  it('a syntax error, or a failing second file, rejects the whole call', async () => {
    const [syntax, second] = [
      await tasks([file(1, 'CREAT TABLE x')]),
      await tasks([ONE, file(2, 'DROP TABLE nope;')]),
    ];
    expect([syntax.status, second.status]).toEqual([400, 400]);
    expect(second.error.message).toContain('002-t2.sql');
    expect(existsSync('/tmp/agentage-data-test-victim')).toBe(false);
    expect(readdirSync(join(dataDir, '_migrations', 'tasks', 'lite'))).toEqual([]);
    expect(stray()).toEqual([]);
  });

  it('refuses a symlinked folder at the database and at the extension level; nothing goes through', async () => {
    const victim = join(dataDir, 'victim');
    mkdirSync(victim);
    const root = join(dataDir, '_migrations');
    for (const [link, call] of [
      [join(root, 'tasks', 'lite'), () => tasks([ONE])],
      [join(root, 'notes'), () => migrate('lite', { files: [ONE] })],
    ] as const) {
      renameSync(link, `${link}-real`);
      symlinkSync(victim, link);
      expect((await call()).status).toBe(503);
      expect(readdirSync(victim)).toEqual([]);
    }
  });
});
