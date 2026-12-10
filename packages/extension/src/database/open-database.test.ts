import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, tempPackage } from '../test-support/packages.js';
import {
  databaseFile,
  hasAuthorizer,
  openDatabase,
  type OpenDatabaseInput,
} from './open-database.js';
import { type DatabaseHandle } from './sqlite-database.js';

const AUTHORIZER = await hasAuthorizer();
// The CI leg on a Node with setAuthorizer sets it: there a missing authorizer fails, never skips.
const REQUIRED = process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1';
const NEEDS = 'needs setAuthorizer (Node 24.10 or later)';
const NODE_22 = 'Node without setAuthorizer only';

const MIGRATIONS = {
  'migrations/sqlite/notes/001-notes.sql':
    'create table notes (id integer primary key, body text);',
};

const open: DatabaseHandle[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const at = async (files: Record<string, string> = MIGRATIONS) => ({
  dataDir: await tempDir('agentage-db-test-'),
  ownerId: 'memory',
  ownerDir: await tempPackage(files),
  name: 'notes',
});

const opened = async (input: OpenDatabaseInput) => {
  const db = await openDatabase(input);
  open.push(db);
  return db;
};

describe('openDatabase own', () => {
  it('answers LOCAL_ADMIN on the admin door: a local host has no data service', async () => {
    const db = await opened({ ...(await at()), mode: 'own' });
    expect(() => db.admin('ticket 1', { user: 'u_2' })).toThrow(
      expect.objectContaining({ code: 'LOCAL_ADMIN' })
    );
  });

  it('makes the file, applies the migrations and counts them in user_version', async () => {
    const where = await at();
    const db = await opened({ ...where, mode: 'own' });
    expect(existsSync(databaseFile(where))).toBe(true);
    expect(await db.get('PRAGMA user_version')).toEqual({ user_version: 1 });
    expect(await db.get('PRAGMA journal_mode')).toEqual({ journal_mode: 'wal' });
    expect(await db.run('insert into notes (body) values (?)', ['a'])).toEqual({
      changes: 1,
      lastInsertRowid: 1,
    });
    expect(await db.all('select body from notes where id = :id', { id: 1 })).toEqual([
      { body: 'a' },
    ]);
  });

  it('applies only the files a file that is behind lacks', async () => {
    const where = await at();
    (await openDatabase({ ...where, mode: 'own' })).close();
    const next = join(where.ownerDir, 'migrations/sqlite/notes/002-tags.sql');
    await writeFile(next, 'alter table notes add column tag text;');
    const db = await opened({ ...where, mode: 'own' });
    expect(await db.get('PRAGMA user_version')).toEqual({ user_version: 2 });
    await db.run("insert into notes (body, tag) values ('b', 't')");
  });

  it('rolls a failed batch back as one transaction', async () => {
    const db = await opened({ ...(await at()), mode: 'own' });
    const steps = [
      { sql: "insert into notes (body) values ('x')" },
      { sql: 'insert into nope values (1)' },
    ];
    await expect(db.batch(steps)).rejects.toThrow('no such table: nope');
    expect(await db.all('select * from notes')).toEqual([]);
    await db.batch([{ sql: 'insert into notes (body) values (?)', params: ['y'] }]);
    expect(await db.get<{ n: number }>('select count(*) as n from notes')).toEqual({ n: 1 });
  });

  it('stops on a migration that fails and names the file', async () => {
    const where = await at({ 'migrations/sqlite/notes/001-bad.sql': 'create tabel x;' });
    await expect(openDatabase({ ...where, mode: 'own' })).rejects.toThrow(
      'sqlite migration 001-bad.sql'
    );
  });
});

describe.runIf(AUTHORIZER || REQUIRED)('openDatabase migrations and the authorizer', () => {
  const HOSTILE = [
    ['ATTACH', (dir: string) => `attach database '${dir}/other.db' as o;`],
    ['VACUUM INTO', (dir: string) => `vacuum into '${dir}/copy.db';`],
    ['load_extension', () => "select load_extension('x');"],
    ['user_version', () => 'pragma user_version = 99;'],
    ['max_page_count', () => 'pragma max_page_count = 99999999;'],
    ['COMMIT', () => 'commit; create table late (x);'],
  ] as const;

  it('D18: a migration that names a file or the ledger is refused and makes no file', async () => {
    const elsewhere = await tempDir('agentage-db-elsewhere-');
    for (const [label, sql] of HOSTILE) {
      const where = await at({
        'migrations/sqlite/notes/001-ok.sql': 'create table ok (x);',
        'migrations/sqlite/notes/002-bad.sql': `create table half (x); ${sql(elsewhere)}`,
      });
      await expect(openDatabase({ ...where, mode: 'own' }), label).rejects.toThrow(
        /002-bad\.sql: (.*not authorized|cannot VACUUM)/
      );
    }
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('still lets a migration use foreign keys, triggers, views and indexes', async () => {
    const where = await at({
      'migrations/sqlite/notes/001-all.sql': `pragma foreign_keys = on;
        create table a (id integer primary key); create table b (a_id integer references a(id));
        create index b_a on b (a_id); create view v as select * from a;
        create trigger t after insert on a begin insert into b values (new.id); end;`,
    });
    const db = await opened({ ...where, mode: 'own' });
    await db.run('insert into a default values');
    expect(await db.get<{ n: number }>('select count(*) as n from b')).toEqual({ n: 1 });
  });
});

describe('openDatabase names and SQL', () => {
  it('refuses an owner or a name that would leave the data dir', async () => {
    const where = await at();
    for (const bad of [{ name: '../../../escaped' }, { ownerId: '../x' }, { name: 'a/b' }])
      await expect(openDatabase({ ...where, ...bad, mode: 'own' })).rejects.toMatchObject({
        code: 'BAD_NAME',
      });
    expect(existsSync(join(where.dataDir, '..', '..', 'escaped.db'))).toBe(false);
  });

  it('refuses a call of two statements and keeps the table', async () => {
    const db = await opened({ ...(await at()), mode: 'own' });
    for (const call of [db.run, db.all, db.get])
      await expect(
        call("insert into notes (body) values ('a'); drop table notes")
      ).rejects.toMatchObject({
        code: 'BAD_SQL',
      });
    await expect(db.batch([{ sql: 'select 1; drop table notes' }])).rejects.toMatchObject({
      code: 'BAD_SQL',
    });
    expect(await db.all("select * from notes where body = 'a;b' -- ; drop")).toEqual([]);
    await db.run("insert into notes (body) values ('x;y');");
  });

  it('refuses transaction control inside a batch and applies none of it', async () => {
    const db = await opened({ ...(await at()), mode: 'own' });
    for (const sql of ['COMMIT', 'begin', 'END', 'rollback', 'savepoint s', 'release s']) {
      const steps = [{ sql: "insert into notes (body) values ('x')" }, { sql }];
      await expect(db.batch(steps)).rejects.toMatchObject({ code: 'BAD_SQL' });
    }
    expect(await db.all('select * from notes')).toEqual([]);
  });
});

describe('transaction control outside batch', () => {
  it('is refused in run, all and get of own and read handles; batch still works', async () => {
    const where = await at();
    for (const mode of ['own', 'read'] as const) {
      const db = await opened({ ...where, mode });
      for (const sql of [
        'BEGIN IMMEDIATE',
        ' commit',
        'END',
        'rollback',
        'SAVEPOINT s',
        'release s',
      ])
        for (const op of ['run', 'all', 'get'] as const)
          await expect(db[op](sql)).rejects.toMatchObject({ code: 'NO_TRANSACTION' });
    }
    const own = await opened({ ...where, mode: 'own' });
    await own.batch([{ sql: "insert into notes (body) values ('b')" }]);
    expect(await own.all('select body from notes')).toEqual([{ body: 'b' }]);
  });
});

describe('openDatabase read', () => {
  it('migrates a missing file through the owner first, then refuses a write', async () => {
    const where = await at();
    const db = await opened({ ...where, mode: 'read' });
    expect(db.mode).toBe('read');
    expect(await db.all('select * from notes')).toEqual([]);
    await expect(db.run("insert into notes (body) values ('x')")).rejects.toMatchObject({
      name: 'SharedError',
      code: 'READ_ONLY',
      message: expect.stringContaining('readonly'),
    });
  });

  it('names a general SQL error BAD_SQL and keeps SQLite message without the params', async () => {
    const db = await opened({ ...(await at()), mode: 'read' });
    await expect(db.all('select * from nope where a = ?', ['s3cret'])).rejects.toMatchObject({
      code: 'BAD_SQL',
      message: expect.not.stringContaining('s3cret'),
    });
    await expect(db.all('selec 1')).rejects.toMatchObject({
      code: 'BAD_SQL',
      message: expect.stringContaining('syntax error'),
    });
  });

  it('migrates a file that is behind before it opens it', async () => {
    const where = await at();
    await mkdir(join(where.dataDir, 'memory', 'sqlite'), { recursive: true });
    (await openDatabase({ ...where, ownerDir: await tempPackage({}), mode: 'own' })).close();
    const db = await opened({ ...where, mode: 'read' });
    expect(await db.all('select * from notes')).toEqual([]);
  });
});

describe.runIf(AUTHORIZER || REQUIRED)(`the authorizer (${NEEDS})`, () => {
  it('is there', () => expect(AUTHORIZER).toBe(true));

  it('refuses ATTACH and VACUUM INTO on every handle; VACUUM INTO writes no file', async () => {
    const where = await at();
    const copy = join(where.dataDir, 'copy.db');
    for (const mode of ['own', 'read', 'write'] as const) {
      const db = await opened({ ...where, mode });
      await expect(db.run(`attach '${join(where.dataDir, 'x.db')}' as x`)).rejects.toThrow(
        /not authorized/
      );
      await expect(db.run(`attach 'x' as y`)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      await expect(db.run(`vacuum into '${copy}'`)).rejects.toThrow(/authoriz/);
    }
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(where.dataDir, 'x.db'))).toBe(false);
  });

  it('refuses a function such as load_extension with NOT_ALLOWED', async () => {
    const db = await opened({ ...(await at()), mode: 'own' });
    await expect(db.get("select load_extension('x')")).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });

  it('lets a write handle change data and refuses a schema change or a pragma write', async () => {
    const db = await opened({ ...(await at()), mode: 'write' });
    expect((await db.run("insert into notes (body) values ('w')")).changes).toBe(1);
    await expect(db.run('create table t (a)')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(db.run('drop table notes')).rejects.toThrow(/not authorized/);
    await expect(db.run('PRAGMA user_version = 9')).rejects.toThrow(/not authorized/);
    expect(await db.all('select body from notes')).toEqual([{ body: 'w' }]);
    await expect(db.run('BEGIN IMMEDIATE')).rejects.toMatchObject({ code: 'NO_TRANSACTION' });
  });

  it('lets a read handle read only: no pragma, no temp object; batch still begins', async () => {
    const where = await at();
    const db = await opened({ ...where, mode: 'read' });
    await expect(db.run('PRAGMA writable_schema = 1')).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(db.get('PRAGMA user_version')).rejects.toThrow(/not authorized/);
    await expect(db.run('create temp table t (a)')).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(db.run('create temp view v as select 1')).rejects.toThrow(/not authorized/);
    await db.batch([{ sql: 'select count(*) from notes' }]);
    expect(await db.all('select * from notes')).toEqual([]);
  });
});

describe.runIf(!AUTHORIZER)(`write on a ${NODE_22}`, () => {
  it('refuses a write handle with NO_AUTHORIZER', async () => {
    await expect(openDatabase({ ...(await at()), mode: 'write' })).rejects.toMatchObject({
      name: 'SharedError',
      code: 'NO_AUTHORIZER',
    });
  });
});
