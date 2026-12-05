import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { type PgQuery } from './pools.js';

const live = livePg(4);
let fx: PgFixture, one: PgFixture;
const call = (sub: string, c: Parameters<PgFixture['pools']['runCall']>[3], f = fx) =>
  f.pools.runCall(f.target, sub, 'write', c);
const refused = (c: Parameters<typeof call>[1], code: string, sub = 'usr_a') =>
  expect(call(sub, c)).rejects.toMatchObject({ code });

describe.runIf(live)('postgres pools (real roles)', () => {
  beforeAll(async () => {
    [fx, one] = await Promise.all([pgFixture(), pgFixture(1)]);
  });
  afterAll(() => Promise.all([fx?.drop(), one?.drop()]));

  it('all, get, run and batch answer in the spec 3.2 shapes', async () => {
    const [sql, get] = [
      'insert into notes (body) values ($1)',
      'select body from notes where id = $1',
    ];
    expect(await call('usr_a', { op: 'run', sql, params: ['n1'] })).toEqual({ changes: 1 });
    const steps = [sql, sql].map((s, i) => ({ sql: s, params: [`n${i + 2}`] }));
    const changes = { changes: 1 };
    expect(await call('usr_a', { op: 'batch', steps })).toEqual({ results: [changes, changes] });
    const all = await call('usr_a', { op: 'all', sql: 'select body from notes order by id' });
    expect(all).toEqual([{ body: 'n1' }, { body: 'n2' }, { body: 'n3' }]);
    expect(await call('usr_a', { op: 'get', sql: get, params: [-1] })).toBeNull();
  });

  it('a batch is one transaction; control words and named params are refused', async () => {
    const steps = [{ sql: "insert into notes (body) values ('lost')" }, { sql: 'select 1/0' }];
    await refused({ op: 'batch', steps }, 'BAD_SQL', 'usr_b');
    expect(await call('usr_b', { op: 'all', sql: 'select body from notes' })).toEqual([]);
    for (const sql of ['commit', ' /* x */ BEGIN', '-- c\nrollback', 'start transaction'])
      await refused({ op: 'run', sql }, 'NO_TRANSACTION');
    await refused({ op: 'batch', steps: [{ sql: 'savepoint s' }] }, 'NO_TRANSACTION');
    await refused({ op: 'all', sql: 'select 1', params: { a: 1 } }, 'BAD_SQL');
  });

  it('no session state reaches the next call; an error destroys the connection', async () => {
    const as = <T>(sub: string, fn: (q: PgQuery) => Promise<T>) =>
      one.pools.runAs(one.target, sub, 'write', fn);
    const dirty =
      "select pg_backend_pid() as pid, set_config('search_path', 'agentage', false), set_config('statement_timeout', '0', false), pg_advisory_lock(42)";
    const first = (await as('usr_a', (q) => q(dirty))).rows[0]?.['pid'];
    const look =
      "select pg_backend_pid() as pid, current_setting('search_path') as sp, current_setting('statement_timeout') as st, (select count(*)::int from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()) as locks";
    const seen = (await as('usr_b', (q) => q(look))).rows[0];
    expect(seen).toEqual({ pid: first, sp: '"$user", public', st: '10s', locks: 0 });
    await expect(as('usr_b', (q) => q('select 1/0'))).rejects.toMatchObject({ code: 'BAD_SQL' });
    const next = (await as('usr_b', (q) => q(look))).rows[0];
    expect(next?.['pid']).not.toBe(first);
  });

  it('D16: 1000 mixed calls of two users on one pool, errors in the middle: no call sees the other', async () => {
    const run = async (i: number) => {
      const sub = i % 3 === 0 ? 'usr_b' : 'usr_a';
      return fx.pools.runAs(fx.target, sub, 'write', async (q) => {
        if (i % 100 === 50) await q('select 1/0');
        if (i % 7 === 0) await q('insert into notes (body) values ($1)', [`d${i}`]);
        const seen = (await q('select owner from notes')).rows.map((r) => r['owner']);
        return seen.every((o) => o === sub) ? 'ok' : `call ${i} saw ${seen.join()}`;
      });
    };
    // 8 workers on a pool of 4: always a queue, never 1000 waiters racing the 5 s connect timeout.
    const out: PromiseSettledResult<string>[] = new Array(1000);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < 1000; i = next++)
        out[i] = await run(i).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason: unknown) => ({ status: 'rejected', reason })
        );
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    expect(out.filter((r) => r.status === 'rejected')).toHaveLength(10);
    expect(out.filter((r) => r.status === 'fulfilled' && r.value !== 'ok')).toEqual([]);
    const sql = "select owner from notes where body like 'd%'";
    expect(await call('usr_b', { op: 'all', sql })).toHaveLength(48);
  });
});
