import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExecutorOf, type TestServer } from '@agentage/extension/internal';
import { SERVICE_LIMITS } from './limits.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer, worker } from './test-support/sql-server.js';

const MIB = 2 ** 20;
const BUDGET_MB = 1024 - 128;
const USERS = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'];
const peaks = new Map<number, number>();
const seen: ExecutorOf = (input) => {
  const one = worker(input);
  if (one.pid !== undefined) peaks.set(one.pid, 0);
  return one;
};
let [server, stop] = [{} as TestServer, async () => {}];
const sql = sqlOn(() => server);

const rssMb = (pid: number) => {
  try {
    const kb = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
    return Number(kb ?? 0) / 1024;
  } catch {
    return 0;
  }
};

const columns = (n: number, expr: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => `${expr(i)} AS c${i}`).join(', ');
const BLOB = () => `randomblob(${SERVICE_LIMITS.length})`;
// The worst accepted row measured: each column a group_concat of a full value (149 MB at one worker).
const CONCAT = () =>
  `(SELECT group_concat(hex(randomblob(${SERVICE_LIMITS.length / 4 - 8})), '') FROM (WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r WHERE n<2) SELECT n FROM r))`;
const ACCEPTED = [
  `SELECT ${columns(SERVICE_LIMITS.column, CONCAT)}`,
  `SELECT ${columns(16, BLOB)}`,
];
const REFUSED = [
  `SELECT ${columns(17, BLOB)}`,
  `SELECT ${columns(1, () => `randomblob(${SERVICE_LIMITS.length + 1})`)}`,
];

beforeAll(async () => {
  const pool = { executor: seen, maxProcs: 4, rssBytes: 144 * MIB, sampleMs: 20 };
  const up = await sqlServer({ pool });
  [server, stop] = [up.server, up.close];
  for (const sub of USERS) seed(up.dataDir, sub);
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS && existsSync('/proc/self/status'))(
  '4 workers under the attack',
  () => {
    it('the worst accepted rows and refused rows at once: the sampled peaks of all workers fit the budget', async () => {
      let run = true;
      const poll = (async () => {
        while (run) {
          for (const [pid, top] of peaks) peaks.set(pid, Math.max(top, rssMb(pid)));
          await sleep(2);
        }
      })();
      const texts = [...ACCEPTED, ...REFUSED, ...ACCEPTED, ...REFUSED];
      const replies = await Promise.all(
        texts.map(async (text, i) =>
          sql(await as(USERS[i] ?? 'u1'), 'lite', { op: 'get', sql: text })
        )
      );
      run = false;
      await poll;
      const codes = replies.map((r) => (r.status === 200 ? 'ok' : r.error.code));
      for (const code of codes.slice(2, 4)) expect(['BAD_SQL', 'TOO_LARGE']).toContain(code);
      for (const code of codes.slice(0, 2)) expect(['ok', 'TOO_LARGE']).toContain(code);
      const sum = [...peaks.values()].reduce((a, b) => a + b, 0);
      expect(peaks.size).toBeGreaterThanOrEqual(4);
      expect(sum).toBeLessThan(BUDGET_MB);
    });
  }
);
