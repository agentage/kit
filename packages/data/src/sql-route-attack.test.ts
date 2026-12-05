import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExecutorOf, type TestServer } from '@agentage/extension/internal';
import { OVER } from './memory-watch.js';
import { createSqlitePool } from './sqlite-pool.js';
import { KEYS } from './test-support/fixture.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer, worker } from './test-support/sql-server.js';

const MIB = 2 ** 20;
// 4 processes of 208 MiB data and their own copy of node's code pages; the service is the rest.
const [CAP_MB, BUDGET_MB] = [208 + 48, 1024 - 128];
const USERS = ['u1', 'u2', 'u3', 'u4'];
const peaks = new Map<number, number>();
const seen: ExecutorOf = (input) => {
  const one = worker(input);
  if (one.pid !== undefined) peaks.set(one.pid, 0);
  return one;
};
let [server, stop, dataDir] = [{} as TestServer, async () => {}, ''];
const sql = sqlOn(() => server);

const rssMb = (pid: number) => {
  try {
    const kb = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
    return Number(kb ?? 0) / 1024;
  } catch {
    return 0;
  }
};

const rep = (n: number, expr: string) => Array(n).fill(expr).join(', ');
// Each asks SQLite for about 1 GB in one native step (the review's attacks).
const ATTACKS = [
  `SELECT max(${rep(999, 'substr(zeroblob(1048576), 1)')}) AS a`,
  `SELECT max(${rep(999, "(zeroblob(1048575) || x'00')")}) AS a`,
  `SELECT length(json_array(${rep(500, 'hex(randomblob(500000))')})) AS a`,
  `SELECT ${Array.from({ length: 64 }, (_, i) => `zeroblob(16000000) AS c${i}`).join(', ')}`,
];

const sampled = async <T>(work: Promise<T>) => {
  let run = true;
  let sum = 0;
  const poll = (async () => {
    while (run) {
      const now = [...peaks.keys()].map((pid) => [pid, rssMb(pid)] as const);
      for (const [pid, mb] of now) peaks.set(pid, Math.max(peaks.get(pid) ?? 0, mb));
      sum = Math.max(
        sum,
        now.reduce((a, [, mb]) => a + mb, 0)
      );
      await sleep(2);
    }
  })();
  const out = await work;
  run = false;
  await poll;
  return { out, sum };
};

beforeAll(async () => {
  const up = await sqlServer({ pool: { executor: seen, maxProcs: 4 } });
  [server, stop, dataDir] = [up.server, up.close, up.dataDir];
  for (const sub of USERS) for (const ext of ['notes', 'tasks']) seed(up.dataDir, sub, ext);
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS && existsSync('/proc/self/status'))('4 capped workers', () => {
  it('8 attack calls of 2 extensions: TOO_LARGE, each worker under its cap, the sum under budget', async () => {
    const calls = USERS.flatMap((sub, i) =>
      (['notes', 'tasks'] as const).map(async (ext) => {
        const body = { op: 'get', sql: ATTACKS[i] };
        return sql(await as(sub, 'write', ext), 'lite', body, {}, KEYS[ext]);
      })
    );
    const { out, sum } = await sampled(Promise.all(calls));
    for (const reply of out) expect([reply.status, reply.error.code]).toEqual([413, 'TOO_LARGE']);
    for (const top of peaks.values()) expect(top).toBeLessThan(CAP_MB);
    expect(sum).toBeLessThan(BUDGET_MB);
    const after = await sql(
      await as('u1', 'read', 'tasks'),
      'lite',
      {
        op: 'get',
        sql: 'SELECT 1 AS one',
      },
      {},
      KEYS.tasks
    );
    expect(after.data).toEqual({ one: 1 });
  });

  it('a 6 MiB value in the request, a 16 MiB value made in SQL and 40 columns are served', async () => {
    const auth = await as('u1');
    const six = {
      op: 'run',
      sql: 'INSERT INTO t (body) VALUES (?)',
      params: ['x'.repeat(6 * MIB)],
    };
    expect((await sql(auth, 'lite', six)).status).toBe(200);
    const made = `INSERT INTO t (body) VALUES (printf('%.*c', ${16 * MIB - 64}, 'y'))`;
    expect((await sql(auth, 'lite', { op: 'run', sql: made })).status).toBe(200);
    const back = { op: 'get', sql: "SELECT length(upper(body)) AS n FROM t WHERE body LIKE 'y%'" };
    expect((await sql(auth, 'lite', back)).data).toEqual({ n: 16 * MIB - 64 });
    const columns = Array.from({ length: 40 }, (_, i) => `${i} AS c${i}`).join(', ');
    const wide = await sql(auth, 'lite', { op: 'get', sql: `SELECT ${columns}` });
    expect(Object.keys(wide.data as object)).toHaveLength(40);
  });

  it('the watch is the second layer: a worker past a low resident limit is stopped', async () => {
    const pool = createSqlitePool({ executor: worker, rssBytes: 80 * MIB, sampleMs: 5 });
    const file = seed(dataDir, 'u-watch');
    const input = { dataDir, ownerId: 'notes', name: 'lite', mode: 'write', file } as const;
    const big = `SELECT length(upper(printf('%.*c', ${15 * MIB}, 'x'))) AS n`;
    expect(await pool.call(input, { op: 'get', sql: big })).toEqual(OVER);
    await pool.close();
  });
});
