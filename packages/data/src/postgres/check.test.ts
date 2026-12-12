import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { ownedTableSql } from '@agentage/extension/internal';
import { catalogFindings } from './check.js';
import { installGuard } from './guard-install.js';

const live = livePg(3);
const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
let fx: PgFixture;
let root: pg.Client;
const roles = () => ({ owner: fx.owner, app: fx.app, admin: `${fx.owner}__x` });

beforeAll(async () => {
  if (!live) return;
  fx = await pgFixture();
  await installGuard(fx.controlUrl(), roles(), log);
  const url = new URL(process.env['DATA_PG_URL'] ?? '');
  url.pathname = `/${fx.owner}`;
  root = new pg.Client(url.toString());
  await root.connect();
});
afterAll(async () => {
  await root?.end();
  await fx?.drop();
});

// The change as the superuser, the check in the same transaction, then a rollback.
const findingsAfter = async (text: string) => {
  await root.query('begin');
  try {
    await root.query(text);
    await root.query('set local search_path = pg_catalog, pg_temp');
    return await catalogFindings(root, roles());
  } finally {
    await root.query('rollback');
  }
};

describe.runIf(live)('the one catalog check', () => {
  it('a fresh install has no finding, and caller() depends only on pgcrypto functions', async () => {
    expect(await catalogFindings(root, roles())).toEqual([]);
    const deps = await root.query<{
      f: string;
      ext: string | null;
    }>(`select d.refobjid::regprocedure::text as f,
      (select x.extname from pg_depend e join pg_extension x on x.oid = e.refobjid
        where e.objid = d.refobjid and e.deptype = 'e') as ext from pg_depend d
      where d.objid = 'agentage.caller()'::regprocedure and d.refclassid = 'pg_proc'::regclass`);
    expect(deps.rows.map((r) => [r.f, r.ext]).sort()).toEqual([
      ['agentage.digest(text,text)', 'pgcrypto'],
      ['agentage.hmac(bytea,bytea,text)', 'pgcrypto'],
    ]);
  });

  it('passes the installed database and finds each kind of change by name', async () => {
    expect(await catalogFindings(root, roles())).toEqual([]);
    const { owner, app } = fx;
    const cases: [string, string][] = [
      [
        'drop policy agentage_owner on notes; create policy agentage_owner on notes as restrictive using (true)',
        'public.notes is not under the rule',
      ],
      ['alter table notes no force row level security', 'public.notes is not under the rule'],
      ['alter table notes alter column owner drop default', 'public.notes is not under the rule'],
      [`grant truncate on notes to ${app}`, `public.notes grants of ${app}`],
      [
        'create function public.d() returns int language sql security definer as $f$ select 1 $f$',
        'security definer public.d()',
      ],
      [
        'create schema s2; grant usage on schema s2 to public; create table s2.t (x int)',
        's2.t is not under the rule',
      ],
      [
        'create foreign data wrapper w; create server fs foreign data wrapper w; create foreign table ft (x int) server fs',
        'foreign table public.ft',
      ],
      [`alter default privileges for role ${owner} grant select on tables to public`, 'to PUBLIC'],
      [
        'create function agentage.x() returns int language sql as $f$ select 1 $f$',
        'function agentage.x()',
      ],
      ['create materialized view mv as select 1', 'materialized view public.mv'],
      [`create view v as select 1 as one; grant select on v to ${app}`, 'view public.v'],
      ['create rule r as on update to notes do instead nothing', 'rule r on public.notes'],
      [
        'create trigger tr before update on notes for each row execute function suppress_redundant_updates_trigger()',
        'trigger tr on public.notes',
      ],
      [
        `grant insert on agentage.migrations to ${owner}`,
        `agentage.migrations written by ${owner}`,
      ],
      [
        `alter function agentage.hmac(bytea, bytea, text) owner to ${owner}`,
        'agentage.caller() calls',
      ],
      ['grant usage on language plpgsql to public', `plpgsql for ${app}`],
      [`alter role ${app} bypassrls`, `role ${app} is superuser or bypasses RLS`],
      [`grant ${owner} to ${app}`, `role ${app} is a member of ${owner}`],
      [`alter role ${owner} bypassrls`, `role ${owner} is superuser or bypasses RLS`],
      [`alter role ${owner} createrole`, `role ${owner} can create roles or databases`],
      [`grant ${app} to ${owner}`, `role ${owner} is a member of ${app}`],
      [`create sequence sq; grant select on sq to ${app}`, `sequence public.sq grants of ${app}`],
    ];
    for (const [text, finding] of cases)
      expect([text, (await findingsAfter(text)).join('; ')]).toEqual([
        text,
        expect.stringContaining(finding),
      ]);
  });

  it('passes an invoker view, a ruled partition and a table in a schema the app cannot use', async () => {
    const ok = [
      `create view v with (security_invoker = true) as select 1 as one; grant select on v to ${fx.app}`,
      'create schema hidden; create table hidden.t (x int)',
    ];
    for (const text of ok) expect(await findingsAfter(text)).toEqual([]);
    const admin = `${fx.owner}__x`;
    const parts = [
      `set local role ${fx.owner}`,
      'create table p (k int) partition by range (k)',
      'create table p1 partition of p for values from (0) to (10)',
      ownedTableSql('p', admin),
      ownedTableSql('p1', admin, { partition: true }),
    ].join(';\n');
    expect(await findingsAfter(parts)).toEqual([]);
    const unruled = parts.replace(ownedTableSql('p1', admin, { partition: true }), 'select 1');
    expect(await findingsAfter(unruled)).toEqual(['public.p1 is not under the rule']);
  });

  it('checks 50 tables in one query', async () => {
    const owner = [`set local role ${fx.owner}`];
    const tables = Array.from({ length: 50 }, (_, i) => [
      `create table t${i} (id int)`,
      ownedTableSql(`t${i}`, `${fx.owner}__x`),
    ]).flat();
    expect(await findingsAfter([...owner, ...tables].join(';\n'))).toEqual([]);
  });
});
