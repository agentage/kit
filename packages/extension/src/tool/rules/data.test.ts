import { describe, expect, it } from 'vitest';
import { json, SPEC_MANIFEST, tempPackage } from '../../test-support/packages.js';
import { check } from '../check.js';
import { problemLines } from '../format.js';
import { data, sqlFindings } from './data.js';
import { userColumns } from './data-user.js';

const pg = (sql: string) =>
  sqlFindings('m.sql', sql, 'postgres').map((f) => f.problem.split(':')[0]);

const BAD: Array<[string, string, string]> = [
  ['data-policy', 'alter table t disable row level security', 'drop'],
  ['data-policy', 'ALTER TABLE t NO FORCE ROW LEVEL SECURITY', 'drop'],
  ['data-policy', 'drop policy agentage_owner on t', 'drop'],
  ['data-policy', 'create policy "agentage_owner" on t using (true)', 'drop'],
  ['data-privilege', 'create function f() returns int security definer as $$ select 1 $$', ''],
  ['data-privilege', 'set local role postgres', ''],
  ['data-privilege', 'reset role', ''],
  ['data-privilege', 'set session authorization admin', ''],
  ['data-privilege', "select set_config('Agentage.user', 'x', true)", ''],
  ['data-privilege', 'set local agentage.user = 1', ''],
  ['data-privilege', 'alter role x superuser', ''],
  ['data-privilege', 'grant agentage_app to me', ''],
  ['data-privilege', "do $$ begin execute 'x'; reset role; end $$", ''],
  ['data-truncate', 'TRUNCATE t', ''],
  ['data-truncate', 'do $b$ begin truncate t; end $b$', ''],
  ['data-view', 'create view v as select * from t', ''],
  ['data-view', 'create or replace temp view v with (security_barrier) as select 1', ''],
  ['data-view', 'create materialized view v as select 1', ''],
];

const GOOD = [
  'create table t (id int, note text)',
  "insert into t values (1, 'truncate; reset role; security definer')",
  '-- truncate t\n/* disable row level security */ select 1',
  'create view v with (security_invoker = true) as select * from t',
  'grant select on t to reader',
  "select set_config('app.name', 'x', true), $1",
];

describe('postgres rules', () => {
  it.each(BAD)('%s refuses: %s', (id, sql) => {
    expect(pg(sql)).toContain(id);
  });

  it.each(GOOD)('passes: %s', (sql) => {
    expect(pg(sql)).toEqual([]);
  });

  it('warns on a reference, with the line', () => {
    const [hit] = sqlFindings(
      'm.sql',
      'create table b (\n  a int references a (id)\n)',
      'postgres'
    );
    expect(hit).toMatchObject({ line: 2, warning: true });
    expect(hit?.problem).toMatch(/^data-reference: .*row of another user exists/);
  });
});

describe('sqlite rules', () => {
  const lite = (sql: string) =>
    sqlFindings('m.sql', sql, 'sqlite').map((f) => f.problem.split(':')[0]);

  it.each([
    "attach 'x.db' as x",
    'pragma journal_mode = off',
    "select load_extension('x')",
    "vacuum into 'x'",
  ])('refuses: %s', (sql) => expect(lite(sql)).toEqual(['data-sqlite']));

  it('passes plain SQLite and ignores the postgres rules', () => {
    expect(lite('create table t (id integer); truncate t; select "attach"')).toEqual([]);
  });
});

describe('data rule', () => {
  const run = async (files: Record<string, string>, agentage: object = SPEC_MANIFEST.agentage) => {
    const manifest = { ...SPEC_MANIFEST, agentage };
    const dir = await tempPackage({ 'package.json': json(manifest), ...files });
    return check(dir, { rules: [data] });
  };

  it('passes a package with no migrations or clean ones', async () => {
    expect((await run({})).conforms).toBe(true);
    expect((await run({ 'migrations/001-a.sql': 'create table a (id int);' })).problems).toEqual(
      []
    );
  });

  it('names file and line in postgres and sqlite migrations', async () => {
    const report = await run({
      'migrations/001-a.sql': 'select 1;\ntruncate a;',
      'migrations/postgres/main/001-a.sql': 'reset role;',
      'migrations/sqlite/main/001-a.sql': 'attach x as y;',
    });
    expect(problemLines(report)).toEqual([
      expect.stringContaining('data: migrations/001-a.sql:2 data-truncate'),
      expect.stringContaining('data: migrations/postgres/main/001-a.sql:1 data-privilege'),
      expect.stringContaining('data: migrations/sqlite/main/001-a.sql:1 data-sqlite'),
    ]);
  });

  it('refuses a global database that others may write', async () => {
    const agentage = {
      ...SPEC_MANIFEST.agentage,
      databases: { stats: { global: true, share: 'write' } },
    };
    const report = await run({}, agentage);
    expect(report.conforms).toBe(false);
    expect(report.problems[0]?.problem).toMatch(/^data-global-write: .*only its owner extension/);
    const mine = { databases: { stats: { global: true, share: 'read' }, own: { share: 'write' } } };
    expect((await run({}, { ...SPEC_MANIFEST.agentage, ...mine })).conforms).toBe(true);
  });

  it('warns on a store column that names a user, unless the table is host data', async () => {
    const files = {
      'migrations/001-a.sql': 'create table machines (id text primary key, user_id text);',
      'migrations/002-b.sql':
        'create table audit (sub text);\nalter table t add column owner text;',
      'migrations/postgres/notes/001-a.sql': 'create table notes (owner text);',
    };
    const report = await run(files);
    expect(report.conforms).toBe(true);
    expect(report.warnings?.map((w) => `${w.file}:${w.line} ${w.problem.split(',')[0]}`)).toEqual([
      'migrations/001-a.sql:1 data-store-user: table machines has the column user_id',
      'migrations/002-b.sql:1 data-store-user: table audit has the column sub',
      'migrations/002-b.sql:2 data-store-user: table t has the column owner',
    ]);
    const hostData = {
      audit: 'the audit row names the caller',
      t: 'host rows of the installations',
      gone: 'a table that moved to a database of users',
    };
    const allowed = await run(files, { ...SPEC_MANIFEST.agentage, hostData });
    expect(allowed.warnings?.map((w) => w.file)).toEqual(['migrations/001-a.sql', 'package.json']);
    expect(allowed.warnings?.[1]?.problem).toContain('hostData names table gone');
  });

  it('warns on a user column in a global database, not in a database of users', async () => {
    const agentage = { ...SPEC_MANIFEST.agentage, databases: { map: { global: true }, mine: {} } };
    const report = await run(
      {
        'migrations/sqlite/map/001-a.sql': 'create table entries (id int, email text);',
        'migrations/sqlite/mine/001-a.sql': 'create table rows (user_id text);',
      },
      agentage
    );
    expect(report.warnings?.map((w) => w.problem.split(':')[0])).toEqual(['data-global-user']);
  });
});

describe('user columns', () => {
  it.each([
    [
      'create table if not exists public.t (\n  id int,\n  "Owner" text,\n  primary key (id)\n)',
      't owner 3',
    ],
    ["CREATE UNLOGGED TABLE t (sub text, constraint c check (sub <> ''))", 't sub 1'],
    [
      'alter table only s.t add column if not exists account_id text, add email text',
      't account_id 1|t email 1',
    ],
    ['alter table t rename column a to user', 't user 1'],
    ['alter table t rename a to owner_sub', 't owner_sub 1'],
    ['create global temporary table x (owner text)', 'x owner 1'],
  ])('%s', (sql, want) => {
    const got = userColumns(sql).map((c) => `${c.table} ${c.column} ${c.line}`);
    expect(got.join('|')).toBe(want);
  });

  it.each([
    'create table t (id int, user_name text, owner_kind text)',
    'alter table t add constraint owner check (true)',
    "insert into t (user_id) values ('x')",
    'create index on t (user_id)',
    'alter table t rename to email',
    'alter table t rename constraint c to owner',
  ])('none in: %s', (sql) => expect(userColumns(sql)).toEqual([]));
});
