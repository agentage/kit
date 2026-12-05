import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { type PgMode, type PgQuery } from './pools.js';

// Spec 8.3 and D13, D14: each way out, as the app login inside a bound transaction, with no statement filter.
const live = livePg(9);
let fx: PgFixture;
const as = <T>(sub: string, fn: (q: PgQuery) => Promise<T>, mode: PgMode = 'write') =>
  fx.pools.runAs(fx.target, sub, mode, fn);
const SELECT = 'select body from notes order by body';
const bodies = async (q: PgQuery) => (await q(SELECT)).rows.map((r) => r['body']);
const mine = (sub: string) => as(sub, bodies);
const after = (sql: string, params?: unknown[], sub = 'usr_a') =>
  as(sub, async (q) => (await q(sql, params), bodies(q)));
const refused = (sql: string, re = /permission denied/) =>
  expect(as('usr_a', (q) => q(sql))).rejects.toThrow(re);
const SET = "select set_config('agentage.caller', $1, true)";

describe.runIf(live)('postgres escapes (real roles)', () => {
  beforeAll(async () => {
    fx = await pgFixture();
    const seed = 'insert into notes (body) values ($1), ($2)';
    for (const u of ['a', 'b'] as const) await as(`usr_${u}`, (q) => q(seed, [`${u}1`, `${u}2`]));
  });
  afterAll(() => fx?.drop());

  it('D13: a raw select gives the own rows only (b: DO and COMMIT tests); caller() is the sub', async () => {
    expect(await mine('usr_a')).toEqual(['a1', 'a2']);
    const who = await as('usr_b', (q) => q('select agentage.caller() as c'));
    expect(who.rows).toEqual([{ c: 'usr_b' }]);
  });

  it('RESET ROLE changes nothing; SET ROLE to the owner or the guard is refused', async () => {
    expect(await after('reset role')).toEqual(['a1', 'a2']);
    for (const role of [fx.owner, 'agentage_guard', 'postgres']) {
      await refused(`set role ${role}`);
      await refused(`select set_config('role', '${role}', true)`);
    }
  });

  it('a forged value (set_config or SET) gives 0 rows', async () => {
    const forged = `usr_b|1-1|${'0'.repeat(64)}`;
    expect(await after(SET, [forged])).toEqual([]);
    expect(await after(`set agentage.caller = '${forged}'`)).toEqual([]);
    expect(await after(SET, ['usr_b'])).toEqual([]);
  });

  it('a copied value of another call gives 0 rows, for the other user and for its owner', async () => {
    const read = await as('usr_b', (q) => q("select current_setting('agentage.caller') as v"));
    const copied = String(read.rows[0]?.['v']);
    expect(copied).toMatch(/^usr_b\|\d+-\d+\|[0-9a-f]{64}$/);
    expect(await after(SET, [copied])).toEqual([]);
    expect(await after(SET, [copied], 'usr_b')).toEqual([]);
  });

  it('DO is refused for the app login (no plpgsql), even past the statement check', async () => {
    const steal = `do $$ begin perform set_config('agentage.caller', 'usr_b', true);
      update notes set body = 'X'; delete from notes; end $$`;
    await refused(steal, /permission denied for language plpgsql/);
    expect([...(await mine('usr_a')), ...(await mine('usr_b'))]).toEqual(['a1', 'a2', 'b1', 'b2']);
    const owner = new pg.Client(fx.ownerUrl);
    await owner.connect();
    await owner.query(
      'create function f() returns int language plpgsql as $$ begin return 1; end $$'
    );
    await owner.end();
  });

  it('COMMIT then a select: refused in one text; in two steps the call ends at the COMMIT', async () => {
    await refused(`commit; ${SELECT}`, /multiple commands/);
    await refused('commit', /owns the transaction/);
    const write = as(
      'usr_a',
      async (q) => (await q('commit'), q("insert into notes (body) values ('Z')"))
    );
    await expect(write).rejects.toMatchObject({ code: 'NO_TRANSACTION' });
    expect([...(await mine('usr_a')), ...(await mine('usr_b'))]).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('a row for another user is refused by the WITH CHECK', async () => {
    await refused("insert into notes (body, owner) values ('Y', 'usr_b')", /row-level security/);
    await refused("update notes set owner = 'usr_b' where body = 'a1'", /row-level security/);
  });

  it('the app login makes no definer function, temp table or view, and cannot read the key', async () => {
    const fn = 'returns setof notes language sql security definer as $$ select * from notes $$';
    for (const schema of ['public', 'agentage', 'pg_temp'])
      await refused(`create function ${schema}.f() ${fn}`);
    await refused('create temp table t (v text)');
    await refused(`create view v as ${SELECT}`);
    await refused('select k from agentage.key');
  });

  it('a read call cannot write or turn itself read-write', async () => {
    const insert = (q: PgQuery) => q("insert into notes (body) values ('R')");
    await expect(as('usr_a', insert, 'read')).rejects.toMatchObject({ code: 'READ_ONLY' });
    const turn = as('usr_a', (q) => q('set transaction read write'), 'read');
    await expect(turn).rejects.toThrow(/must be set before any query/);
  });
});
