import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEYS } from './test-support/fixture.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';
import { SERVICE_HEADER } from './keys.js';

const live = livePg(4);
let up: Awaited<ReturnType<typeof pgServer>>;
const sql = sqlOn(() => up.server);
const NOTES = {
  name: '001-notes.sql',
  sql: 'create table notes (id serial primary key, body text);',
};
type Reply = {
  status: number;
  data?: { applied: string[]; version: string };
  error?: { code: string };
};

const migrate = async (files: unknown[], key = KEYS.notes.migrate): Promise<Reply> => {
  const headers = { 'content-type': 'application/json', [SERVICE_HEADER]: key };
  const init = { method: 'POST', headers, body: JSON.stringify({ files }) };
  const res = await up.server.fetch('/v1/migrate/pg', init);
  return { status: res.status, ...((await res.json()) as Omit<Reply, 'status'>) };
};
const one = async (q: string) => (await up.fx.sql(q))[0] ?? {};
const ledger = async () => (await one('select count(*)::int as n from agentage.migrations'))['n'];
const insert = (body: string) => ({
  op: 'run',
  sql: 'insert into notes (body) values ($1)',
  params: [body],
});
const ALL = { op: 'all', sql: 'select owner, body from notes order by id' };

beforeAll(async () => {
  if (live) up = await pgServer({ bare: true });
});
afterAll(() => up?.close());

describe.runIf(live)('POST /v1/migrate/:name on postgres', () => {
  it('D13: a plain CREATE TABLE gets the rule; two users see only their own rows', async () => {
    expect((await migrate([NOTES])).data).toEqual({ applied: [NOTES.name], version: NOTES.name });
    const [a, b] = [await as('user-a'), await as('user-b')];
    expect((await sql(a, 'pg', insert('a1'))).data).toEqual({ changes: 1 });
    expect((await sql(b, 'pg', insert('b1'))).data).toEqual({ changes: 1 });
    expect((await sql(a, 'pg', ALL)).data).toEqual([{ owner: 'user-a', body: 'a1' }]);
    expect((await sql(b, 'pg', ALL)).data).toEqual([{ owner: 'user-b', body: 'b1' }]);
    const stats = { op: 'all', sql: "select attname from pg_stats where tablename = 'notes'" };
    expect((await sql(a, 'pg', stats)).data).toEqual([]);
    const wipe = { op: 'run', sql: 'truncate notes' };
    expect((await sql(a, 'pg', wipe)).error?.code).toBe('NOT_ALLOWED');
    expect((await migrate([NOTES])).data).toEqual({ applied: [], version: NOTES.name });
  });

  it('refuses a changed file, an older new file, a bad name, a service key', async () => {
    const changed = { ...NOTES, sql: `${NOTES.sql} -- edit` };
    expect((await migrate([changed])).error?.code).toBe('CONFLICT');
    const older = { name: '000-early.sql', sql: 'create table early (x int);' };
    expect((await migrate([NOTES, older])).error?.code).toBe('CONFLICT');
    expect((await migrate([{ name: '1-x.sql', sql: '' }])).error?.code).toBe('BAD_NAME');
    expect((await migrate([NOTES, NOTES])).error?.code).toBe('BAD_NAME');
    expect(await ledger()).toBe(1);
  });

  it('a file that drops or loosens the rule leaves every table under it again', async () => {
    const loose = [
      'alter table notes disable row level security, no force row level security',
      'drop policy agentage_owner on notes',
      'alter table notes alter column owner set default $$user-a$$',
      `grant all on notes to public, ${up.fx.app}`,
      'create table more (id int)',
    ].join(';\n');
    expect((await migrate([NOTES, { name: '002-loose.sql', sql: loose }])).status).toBe(200);
    const b = await as('user-b');
    expect((await sql(b, 'pg', ALL)).data).toEqual([{ owner: 'user-b', body: 'b1' }]);
    expect((await sql(b, 'pg', { op: 'all', sql: 'select * from more' })).data).toEqual([]);
    expect((await sql(b, 'pg', { op: 'run', sql: 'truncate notes' })).status).toBe(403);
    const rls = await one(
      "select relrowsecurity and relforcerowsecurity as on from pg_class where relname = 'more'"
    );
    expect(rls['on']).toBe(true);
  });

  it('refuses a file that leaves its transaction, changes role or reaches past its rights', async () => {
    await up.fx.sql(
      `do $$ begin create role agentage_app; exception when duplicate_object then null; end $$`
    );
    await up.fx.sql(`grant agentage_app to ${up.fx.owner}`);
    const bad = [
      'create table t1 (x int); commit; create table t2 (x int)',
      'create table t1 (x int); do $d$ begin execute $e$rollback$e$; end $d$',
      'create table t1 (x int); set role agentage_app',
      'create table t1 (x int, owner int)',
      "copy (select 1) to program 'id'",
      'create extension pg_trgm',
      'delete from agentage.key',
      'create or replace function agentage.caller() returns text language sql as $f$ select 1::text $f$',
      'alter table agentage.migrations owner to current_user',
      `grant select on agentage.key to ${up.fx.app}`,
      'create policy wide on notes using (true)',
      'create function f() returns int language sql security definer as $f$ select 1 $f$',
    ];
    const before = await ledger();
    for (const [i, text] of bad.entries()) {
      const reply = await migrate([NOTES, { name: `00${i + 3}-bad.sql`.slice(-11), sql: text }]);
      expect([[400, 403].includes(reply.status), text]).toEqual([true, text]);
    }
    expect(await ledger()).toBe(before);
    expect(
      await one("select count(*)::int as n from pg_class where relname in ('t1', 't2')")
    ).toEqual({ n: 0 });
    // Last: a refused key leaves the body unread, and the service drops that keep-alive socket.
    expect((await migrate([NOTES], KEYS.notes.service)).status).toBe(401);
  });
});
