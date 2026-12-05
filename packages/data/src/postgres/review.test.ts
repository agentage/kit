import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { type PgMode, type PgQuery } from './pools.js';

// The attacks of the 2026-12-05 security review, as the app login of a real postgres.
const live = livePg(6);
let fx: PgFixture, slow: PgFixture;
const as = <T>(fn: (q: PgQuery) => Promise<T>, mode: PgMode = 'write', sub = 'usr_a', f = fx) =>
  f.pools.runAs(f.target, sub, mode, fn);
type Call = Parameters<PgFixture['pools']['runCall']>[3];
const call = (c: Call, mode: PgMode = 'write') => fx.pools.runCall(fx.target, 'usr_a', mode, c);
const one = async (sql: string, f = fx) => (await as((q) => q(sql), 'write', 'usr_z', f)).rows[0];
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );
const sequence = async () => fx.sql('select last_value, is_called from notes_id_seq');

const CONTROL = ['commit', 'end', 'abort', 'rollback', 'commit and chain', 'start transaction'];
const WORDS = [...CONTROL, 'begin', "prepare transaction 'p'"];
const NESTED = '/* /* */ */ ';
// A write that works only outside a read-only transaction; a sequence does not roll back.
const LEAK = "select nextval('notes_id_seq')";
// Each row terminates every other backend of the app login, so an app-login control could lose the race.
const KILL_OTHERS = `select (select count(pg_terminate_backend(pid)) from pg_stat_activity
  where usename = current_user and pid <> pg_backend_pid() and g > 0), pg_stat_clear_snapshot()
  from generate_series(1, 100000000) g`;

describe.runIf(live)('postgres review attacks (real roles)', () => {
  beforeAll(async () => {
    [fx, slow] = await Promise.all([pgFixture(), pgFixture(5, 1_500)]);
  });
  afterAll(() => Promise.all([fx?.drop(), slow?.drop()]));

  it('a call past its deadline, that kills its siblings: killed, and its lock is free', async () => {
    let pid = 0;
    const attack = as(
      async (q) => {
        pid = Number((await q('select pg_backend_pid() as p')).rows[0]?.['p']);
        await q("select set_config('statement_timeout', '0', true), pg_advisory_xact_lock(7)");
        await q(KILL_OTHERS);
      },
      'write',
      'usr_a',
      slow
    );
    expect(await codeOf(attack)).toBe('TIMEOUT');
    const left = 'select count(*)::int as n from pg_stat_activity where pid = $1';
    expect(await slow.sql(left, [pid])).toEqual([{ n: 0 }]);
    expect(await one('select pg_try_advisory_xact_lock(7) as free', slow)).toEqual({ free: true });
    const limits =
      "select current_setting('transaction_timeout') as t, current_setting('idle_in_transaction_session_timeout') as i";
    expect(await one(limits)).toEqual({ t: '15s', i: '15s' });
  }, 20_000);

  it('nested comments do not hide a control word, in a call or a batch step', async () => {
    const before = await sequence();
    for (const word of WORDS) {
      expect(await codeOf(call({ op: 'run', sql: NESTED + word }, 'read'))).toBe('NO_TRANSACTION');
      const steps = [{ sql: 'select 1' }, { sql: NESTED + word }, { sql: LEAK }];
      expect(await codeOf(call({ op: 'batch', steps }, 'read'))).toBe('NO_TRANSACTION');
    }
    expect(await sequence()).toEqual(before);
  });

  it('past the text check, a statement that leaves the bound transaction ends the call', async () => {
    const before = await sequence();
    for (const word of CONTROL)
      expect(await codeOf(as(async (q) => (await q(word), q(LEAK)), 'read'))).toBe(
        'NO_TRANSACTION'
      );
    expect(await codeOf(as(async (q) => (await q('begin'), q(LEAK)), 'read'))).toBe(
      'NO_TRANSACTION'
    );
    expect(await sequence()).toEqual(before);
  });

  it('a reply past the caps stops at the server; memory stays bounded', async () => {
    const rss = process.memoryUsage().rss;
    for (const sql of [
      "select repeat('x', 100000000) from generate_series(1, 30)",
      "select repeat('x', 1000000) from generate_series(1, 100000)",
    ]) {
      const started = Date.now();
      expect(await codeOf(call({ op: 'all', sql }))).toBe('TOO_LARGE');
      expect(Date.now() - started).toBeLessThan(5_000);
    }
    expect(process.memoryUsage().rss - rss).toBeLessThan(600 * 2 ** 20);
  }, 30_000);

  it('the app login cannot change itself, run DO or EXPLAIN: refused before it runs', async () => {
    for (const sql of [
      "alter role current_user password 'pwned'",
      'alter role current_user set lock_timeout = 0',
      "do $$ begin execute 'alter role current_user password ''p'''; end $$",
      'explain select * from notes',
      '/* x */ lock table notes',
    ])
      expect(await codeOf(call({ op: 'run', sql }))).toBe('NOT_ALLOWED');
    const roles = 'select rolconfig from pg_roles where rolname = $1';
    expect(await fx.sql(roles, [fx.app])).toEqual([{ rolconfig: null }]);
    const login = new pg.Client(fx.appUrl);
    await login.connect();
    await login.end();
  });

  it('a changed login password is named in the error', async () => {
    const other = await pgFixture(1);
    try {
      await other.sql(`alter role ${other.app} password 'changed'`);
      const get = other.pools.runCall(other.target, 'usr_a', 'read', {
        op: 'get',
        sql: 'select 1',
      });
      await expect(get).rejects.toThrow(/data login was changed/);
    } finally {
      await other.drop();
    }
  });
});
