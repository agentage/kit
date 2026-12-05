import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';

// A lost control connection, as the review attacked it, on a real postgres.
const live = livePg(3);
let fx: PgFixture;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (check: () => Promise<boolean>, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await check()) return;
  throw new Error('the condition never held');
};
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );
const LIFT = `select set_config('statement_timeout', '0', true), set_config('transaction_timeout', '0', true),
  set_config('idle_in_transaction_session_timeout', '0', true)`;
const call = (sql: string) =>
  fx.pools.runAs(fx.target, 'usr_a', 'write', async (q) => (await q(LIFT), q(sql)));
const kill = 'select pg_terminate_backend(pid) from pg_stat_activity';
const appCount = async () =>
  Number(
    (await fx.sql(`select count(*) from pg_stat_activity where usename = $1`, [fx.app]))[0]?.[
      'count'
    ]
  );

describe.runIf(live)('a lost control connection fails closed', () => {
  beforeAll(async () => {
    fx = await pgFixture(5, 1_500);
    await call('select 1');
  });
  afterAll(() => fx?.drop());
  const control = (lost: boolean) =>
    fx.sql(
      `${lost ? 'revoke' : 'grant'} connect on database ${fx.owner} ${lost ? 'from' : 'to'} agentage_guard`
    );
  const loseControl = async () => {
    await control(true);
    await fx.sql(`${kill} where application_name = 'agentage-data-control' and datname = $1`, [
      fx.owner,
    ]);
  };

  it('a control that never connected refuses calls until it is back', async () => {
    const fresh = await pgFixture(1);
    const run = () =>
      fresh.pools.runCall(fresh.target, 'usr_a', 'read', { op: 'get', sql: 'select 1 as one' });
    try {
      await fresh.sql(`revoke connect on database ${fresh.owner} from agentage_guard`);
      expect(await codeOf(run())).toBe('UNAVAILABLE');
      await fresh.sql(`grant connect on database ${fresh.owner} to agentage_guard`);
      await until(
        () =>
          run().then(
            () => true,
            () => false
          ),
        5_000
      );
    } finally {
      await fresh.drop();
    }
  }, 20_000);

  it('calls past the deadline keep their slot until killed; new calls are refused meanwhile', async () => {
    const started = Date.now();
    const attack = Array.from({ length: 5 }, () =>
      codeOf(call('select pg_advisory_xact_lock(9), pg_sleep(20)'))
    );
    const sleeping = `select count(*)::int as n from pg_stat_activity where wait_event in ('PgSleep', 'advisory')`;
    await until(async () => (await fx.sql(sleeping))[0]?.['n'] === 5, 1_000);
    await loseControl();
    expect(await Promise.all(attack)).toEqual(Array(5).fill('TIMEOUT'));
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await codeOf(call('select 1'))).toBe('UNAVAILABLE');
    expect(await appCount()).toBe(5);
    await control(false);
    await until(async () => (await appCount()) === 0, 10_000);
    const free = await fx.pools.runAs(fx.target, 'usr_b', 'write', (q) =>
      q('select pg_try_advisory_xact_lock(9) as free')
    );
    expect(free.rows).toEqual([{ free: true }]);
    expect(await appCount()).toBeLessThanOrEqual(5);
  }, 30_000);

  it('at reconnect the sweep ends app transactions older than every deadline', async () => {
    const orphan = new pg.Client(fx.appUrl);
    orphan.on('error', () => undefined);
    await orphan.connect();
    await orphan.query('begin; select 1');
    await pause(3_800);
    await loseControl();
    await control(false);
    const pid = (orphan as unknown as { processID: number }).processID;
    const alive = 'select 1 from pg_stat_activity where pid = $1';
    await until(async () => (await fx.sql(alive, [pid])).length === 0, 10_000);
    await orphan.end().catch(() => undefined);
  }, 30_000);
});
