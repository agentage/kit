import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeTempPackages, tempDir, tempPackage } from '../test-support/packages.js';
import { openPrepared, type PgliteInput, type Prepared } from './pglite-prepare.js';

const NOTES = `create table notes (
  id serial primary key,
  body text not null,
  created timestamptz not null default now()
)`;

const at = (dataDir: string, ownerDir: string, user: string): PgliteInput => ({
  dataDir,
  ownerId: 'memory',
  name: 'state',
  ownerDir,
  user,
  mode: 'write',
});

describe('the open sequence of a local postgres database', () => {
  const opened: Prepared[] = [];
  // Every instance ends before its folders go: a test leaves no lock behind.
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((one) => one.end()));
    await removeTempPackages();
  });
  const open = async (input: PgliteInput): Promise<Prepared> => {
    const one = await openPrepared(input);
    opened.push(one);
    return one;
  };
  // Ends one instance now, and takes it off the list.
  const shut = async (one: Prepared) => {
    opened.splice(opened.indexOf(one), 1);
    await one.end();
  };
  // A call by hand: the handle makes the same transaction.
  const call = (one: Prepared, user: string, sql: string): Promise<unknown[]> =>
    one.db.transaction(async (tx) => {
      await tx.query("select set_config('agentage.caller', $1, true)", [user]);
      return (await tx.query(sql)).rows;
    });

  it('makes the roles, the ledger and the rule of the cloud, then runs as the app role', async () => {
    const [data, pkg] = await Promise.all([
      tempDir('kit-pg-data-'),
      tempPackage({ 'migrations/postgres/state/001-notes.sql': NOTES }),
    ]);
    const one = await open(at(data, pkg, 'User-A'));
    expect(existsSync(join(data, 'User-A', 'memory', 'postgres', 'state', 'PG_VERSION'))).toBe(
      true
    );
    expect(
      await one.db.query('select session_user::text as s, current_user::text as c')
    ).toMatchObject({ rows: [{ s: 'agentage_local_app', c: 'agentage_local_app' }] });
    expect(
      await one.db.query(
        `select rolname::text as name, rolsuper as su, rolcanlogin as login
          from pg_catalog.pg_roles where rolname like 'agentage_local%' order by 1`
      )
    ).toMatchObject({
      rows: [
        { name: 'agentage_local_admin', su: false, login: false },
        { name: 'agentage_local_app', su: false, login: false },
        { name: 'agentage_local_owner', su: false, login: false },
      ],
    });
    expect(
      await one.db.query(
        `select polname::text as name from pg_catalog.pg_policy
          where polrelid = 'public.notes'::pg_catalog.regclass order by 1`
      )
    ).toMatchObject({ rows: [{ name: 'agentage_all' }, { name: 'agentage_owner' }] });
    expect(
      await one.db.query(
        `select relrowsecurity as rls, relforcerowsecurity as forced from pg_catalog.pg_class
          where oid = 'public.notes'::pg_catalog.regclass`
      )
    ).toMatchObject({ rows: [{ rls: true, forced: true }] });
    // The app role gets DML and no more; the ledger is not for it.
    expect(
      await one.db.query(
        `select pg_catalog.has_table_privilege('agentage_local_app', 'public.notes', 'SELECT, INSERT, UPDATE, DELETE') as dml,
          pg_catalog.has_table_privilege('agentage_local_app', 'public.notes', 'TRUNCATE') as truncate,
          pg_catalog.has_schema_privilege('agentage_local_app', 'public', 'CREATE') as create`
      )
    ).toMatchObject({ rows: [{ dml: true, truncate: false, create: false }] });
    await expect(call(one, 'User-A', 'select name from agentage.migrations')).rejects.toMatchObject(
      {
        code: '42501',
      }
    );
  });

  it('runs each file in one transaction: a failed file leaves nothing, a changed file is a conflict', async () => {
    const [data, pkg] = await Promise.all([
      tempDir('kit-pg-data-'),
      tempPackage({ 'migrations/postgres/state/001-notes.sql': NOTES }),
    ]);
    const files = join(pkg, 'migrations', 'postgres', 'state');
    await shut(await open(at(data, pkg, 'User-A')));
    await writeFile(join(files, '002-more.sql'), 'create table more (x int)');
    const second = await open(at(data, pkg, 'User-A'));
    expect(await call(second, 'User-A', 'insert into more (x) values (1) returning x')).toEqual([
      { x: 1 },
    ]);
    await expect(
      call(second, 'User-A', "insert into more (x, owner) values (1, 'User-B')")
    ).rejects.toMatchObject({ code: '42501' });
    await shut(second);
    await writeFile(join(files, '003-bad.sql'), 'insert into nope values (1)');
    const failed = openPrepared(at(data, pkg, 'User-A'));
    await expect(failed).rejects.toMatchObject({
      code: 'BAD_SQL',
      message: expect.stringContaining('postgres migration 003-bad.sql'),
    });
    await expect(openPrepared(at(data, pkg, 'User-A'))).rejects.toMatchObject({ code: 'BAD_SQL' });
    await rm(join(files, '003-bad.sql'));
    const third = await open(at(data, pkg, 'User-A'));
    expect(await call(third, 'User-A', 'select x from more')).toEqual([{ x: 1 }]);
    await shut(third);
    await writeFile(join(files, '001-notes.sql'), `${NOTES};`);
    await expect(openPrepared(at(data, pkg, 'User-A'))).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('gives a folder to one process, and refuses the folder of another major before PGlite opens it', async () => {
    const [data, pkg] = await Promise.all([tempDir('kit-pg-data-'), tempPackage({})]);
    const dir = join(data, 'User-A', 'memory', 'postgres', 'state');
    const one = await open(at(data, pkg, 'User-A'));
    await expect(openPrepared({ ...at(data, pkg, 'User-A'), busyMs: 300 })).rejects.toMatchObject({
      code: 'BUSY',
      message: expect.stringContaining(`is open in process ${process.pid}`),
    });
    await shut(one);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'PG_VERSION'), '17');
    await expect(openPrepared(at(data, pkg, 'User-A'))).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: expect.stringContaining('holds PostgreSQL 17 data'),
    });
    expect(existsSync(`${dir}.lock`)).toBe(false);
  });

  it('says UNAVAILABLE when no copy of PGlite is installed', async () => {
    const pkg = await tempPackage({});
    vi.doMock('../store/pglite-store.js', () => ({
      loadPglite: async () => {
        throw new Error('@electric-sql/pglite is not installed');
      },
    }));
    vi.resetModules();
    try {
      const { openPrepared: fresh } = await import('./pglite-prepare.js');
      await expect(fresh(at('/nowhere', pkg, 'User-A'))).rejects.toMatchObject({
        code: 'UNAVAILABLE',
        message: expect.stringContaining('is not installed'),
      });
    } finally {
      vi.doUnmock('../store/pglite-store.js');
      vi.resetModules();
    }
  });
});
