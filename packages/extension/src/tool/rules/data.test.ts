import { describe, expect, it } from 'vitest';
import { json, SPEC_MANIFEST, tempPackage } from '../../test-support/packages.js';
import { check } from '../check.js';
import { problemLines } from '../format.js';
import { data, sqlFindings } from './data.js';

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

  it('warns, never fails, on a global database that others may write', async () => {
    const agentage = {
      ...SPEC_MANIFEST.agentage,
      databases: { stats: { global: true, share: 'write' } },
    };
    const report = await run({}, agentage);
    expect(report.conforms).toBe(true);
    expect(report.warnings?.[0]?.problem).toMatch(/^data-global-write: .*data that all users see/);
    const mine = { databases: { stats: { global: true, share: 'read' }, own: { share: 'write' } } };
    expect((await run({}, { ...SPEC_MANIFEST.agentage, ...mine })).warnings).toBeUndefined();
  });
});
