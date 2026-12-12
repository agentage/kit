import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempPackages, tempDir, tempPackage } from '../test-support/packages.js';
import { openDatabase } from './open-database.js';
import { postgresDir } from './database-path.js';
import { openPgliteDatabase, type PgliteInput, type PgliteHandle } from './pglite-database.js';
import { load } from './pglite-prepare.js';

const NOTES = `create table notes (
  id serial primary key,
  body text not null,
  created timestamptz not null default now()
)`;

const at = (dataDir: string, ownerDir: string, user: string, mode: 'write' | 'read' = 'write') =>
  ({ dataDir, ownerId: 'memory', name: 'state', ownerDir, user, mode }) satisfies PgliteInput;

describe('the handle of a local postgres database', () => {
  const opened: PgliteHandle[] = [];
  // Every handle closes before its folders go: a test leaves no lock behind.
  afterEach(async () => {
    await Promise.all(
      opened.splice(0).map((db) => {
        db.close();
        return db.closed;
      })
    );
    await removeTempPackages();
  });
  const open = async (input: PgliteInput): Promise<PgliteHandle> => {
    const db = await openPgliteDatabase(input);
    opened.push(db);
    return db;
  };
  const place = async (files: Record<string, string> = {}) =>
    Promise.all([tempDir('kit-pg-data-'), tempPackage(files)]) as Promise<[string, string]>;

  it('answers a call as the cloud does', async () => {
    const [data, pkg] = await place({ 'migrations/postgres/state/001-notes.sql': NOTES });
    const db = await open(at(data, pkg, 'User-A'));
    expect(db.mode).toBe('write');
    expect(() => db.admin('ticket 1', { user: 'u_2' })).toThrow(
      expect.objectContaining({ code: 'LOCAL_ADMIN' })
    );
    expect(await db.run("insert into notes (body) values ('a1')")).toEqual({
      changes: 1,
      lastInsertRowid: 0,
    });
    expect(await db.run('insert into notes (body) values ($1)', ['a2'])).toMatchObject({
      changes: 1,
    });
    expect(await db.get('select id, owner, body from notes where id = 2')).toEqual({
      id: 2,
      owner: 'User-A',
      body: 'a2',
    });
    expect(await db.get('select id from notes where id = 9')).toBeUndefined();
    expect(
      await db.all(`select count(*)::int as n, 9007199254740993::bigint as big, 'NaN'::float8 as nan,
        true as b, '\\x00ff'::bytea as by, interval '1 day' as iv,
        '2026-12-10 07:00:00+00'::timestamptz as ts, '{"a": 1}'::jsonb as j from notes`)
    ).toEqual([
      {
        n: 2,
        big: 9007199254740993n,
        nan: 'NaN',
        b: true,
        by: new Uint8Array([0, 255]),
        iv: 'P1D',
        ts: '2026-12-10 07:00:00+00',
        j: '{"a": 1}',
      },
    ]);
    await db.batch([
      { sql: "update notes set body = 'b1' where id = 1" },
      { sql: 'delete from notes where id = 2' },
    ]);
    expect(await db.all('select id, body from notes')).toEqual([{ id: 1, body: 'b1' }]);
  });

  it('refuses what the cloud refuses: another owner, DDL, transaction control, a changed caller', async () => {
    const [data, pkg] = await place({ 'migrations/postgres/state/001-notes.sql': NOTES });
    const db = await open(at(data, pkg, 'User-A'));
    await expect(
      db.run("insert into notes (body, owner) values ('x', 'User-B')")
    ).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(db.run('create table evil (i int)')).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(db.all('commit')).rejects.toMatchObject({ code: 'NO_TRANSACTION' });
    await expect(db.all('select 1', { one: 1 })).rejects.toMatchObject({ code: 'BAD_SQL' });
    await expect(db.all('select pg_catalog.pg_cancel_backend(1)')).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(db.all("select pg_catalog.pg_read_file('/etc/passwd')")).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    // The second statement would write as another user.
    await expect(
      db.batch([
        { sql: "select set_config('agentage.caller', 'User-B', true)" },
        { sql: "insert into notes (body) values ('forged')" },
      ])
    ).rejects.toMatchObject({ code: 'NO_TRANSACTION' });
    expect(await db.all('select count(*)::int as n from notes')).toEqual([{ n: 0 }]);
  });

  it('in one database, an update or a delete never touches the row of another owner', async () => {
    const [data, pkg] = await place({ 'migrations/postgres/state/001-notes.sql': NOTES });
    const a = await open(at(data, pkg, 'User-A'));
    await a.run("insert into notes (body) values ('of A')");
    a.close();
    await a.closed;
    // The row of User-B goes into the same folder by a superuser session, past the handle.
    const raw = async (sql: string) => {
      const { PGlite } = await load(pkg);
      const db = new PGlite(postgresDir(at(data, pkg, 'User-A')));
      try {
        await db.exec("select set_config('agentage.caller', 'User-B', false)");
        return (await db.query<{ owner: string; body: string }>(sql)).rows;
      } finally {
        await db.close();
      }
    };
    await raw("insert into notes (body) values ('of B')");
    const again = await open(at(data, pkg, 'User-A'));
    expect(await again.all('select body from notes')).toEqual([{ body: 'of A' }]);
    expect(await again.run("update notes set body = 'x' where owner = 'User-B'")).toMatchObject({
      changes: 0,
    });
    expect(await again.run("delete from notes where body = 'of B'")).toMatchObject({ changes: 0 });
    await expect(again.run("update notes set owner = 'User-B'")).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect(await again.run("update notes set body = 'A2'")).toMatchObject({ changes: 1 });
    expect(await again.run('delete from notes')).toMatchObject({ changes: 1 });
    again.close();
    await again.closed;
    expect(await raw('select owner, body from notes')).toEqual([{ owner: 'User-B', body: 'of B' }]);
  });

  it('reads only as a read handle, and a user sees the rows of that user alone', async () => {
    const [data, pkg] = await place({ 'migrations/postgres/state/001-notes.sql': NOTES });
    const a = await open(at(data, pkg, 'User-A'));
    await a.run("insert into notes (body) values ('of A')");
    a.close();
    await a.closed;
    const b = await open(at(data, pkg, 'User-B', 'read'));
    expect(b.mode).toBe('read');
    expect(await b.all('select body from notes')).toEqual([]);
    await expect(b.run("insert into notes (body) values ('of B')")).rejects.toMatchObject({
      code: 'READ_ONLY',
    });
    expect(await b.all('select count(*)::int as n from notes')).toEqual([{ n: 0 }]);
  });

  it('runs the calls of one handle one at a time', async () => {
    const [data, pkg] = await place({ 'migrations/postgres/state/001-notes.sql': NOTES });
    const db = await open(at(data, pkg, 'User-A'));
    const done = await Promise.all([
      db.all('select 1 as a'),
      db.get('select 2 as b'),
      db.run("insert into notes (body) values ('a1')"),
      db.batch([{ sql: "insert into notes (body) values ('a2')" }]),
    ]);
    expect(done).toEqual([[{ a: 1 }], { b: 2 }, { changes: 1, lastInsertRowid: 0 }, undefined]);
  });

  it('opens through openDatabase for the type postgres, and frees its folder at the close', async () => {
    const [data, pkg] = await place();
    const db = await openDatabase({
      dataDir: data,
      ownerId: 'memory',
      ownerDir: pkg,
      name: 'state',
      mode: 'write',
      type: 'postgres',
      user: 'User-A',
    });
    expect(await db.all('select 1 as ok')).toEqual([{ ok: 1 }]);
    const dir = join(data, 'User-A', 'memory', 'postgres', 'state');
    expect(existsSync(`${dir}.lock`)).toBe(true);
    db.close();
    for (let i = 0; i < 200 && existsSync(`${dir}.lock`); i++)
      await new Promise((r) => setTimeout(r, 10));
    expect(existsSync(`${dir}.lock`)).toBe(false);
  });
});
