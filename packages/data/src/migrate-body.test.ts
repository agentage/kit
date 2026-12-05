import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DbOutcome, type ExecutorOf, type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { migrateOn, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';
import { SERVICE_HEADER } from './keys.js';

const gates: (() => void)[] = [];
// A worker whose answer waits for the test: a validation that is slow.
const slow: ExecutorOf = () => ({
  pid: 1,
  call: () => new Promise<DbOutcome>((done) => gates.push(() => done({ ok: true, value: null }))),
  close: async () => undefined,
});
const file = (n: number) => ({ name: `00${n}-t.sql`, sql: `CREATE TABLE t${n} (id INTEGER);` });
const set = (n: number) => ({ files: Array.from({ length: n }, (_, at) => file(at + 1)) });
const tick = () => new Promise((r) => setTimeout(r, 30));

let [server, stop] = [{} as TestServer, async () => {}];
const migrate = migrateOn(() => server);

beforeAll(async () => {
  const up = await sqlServer({
    pool: { executor: slow, status: () => ({ rss: () => 0, close: () => undefined }) },
    config: (c) => ({ ...c, limits: { ...c.limits, bodyBytes: 1024 * 1024 } }),
  });
  [server, stop] = [up.server, up.close];
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('the migrate route admits a body like the SQL route', () => {
  it('takes two calls in flight for a key, answers the third 429 BUSY, and frees a slot at the end', async () => {
    const one = migrate('lite', set(1));
    await tick();
    const two = migrate('lite', set(2));
    await tick();
    const busy = await migrate('lite', set(3));
    expect([busy.status, busy.error.code]).toEqual([429, 'BUSY']);
    gates[0]?.();
    await tick();
    gates[1]?.();
    expect([(await one).status, (await two).status]).toEqual([200, 200]);
    const next = migrate('lite', set(3));
    await tick();
    gates[2]?.();
    expect((await next).status).toBe(200);
  });

  it('refuses a body with no Content-Length (411) and a body over the budget (429), unread', async () => {
    const headers = { [SERVICE_HEADER]: KEYS.notes.migrate, 'content-type': 'application/json' };
    const chunk = new ReadableStream({
      start: (c) => (c.enqueue(new TextEncoder().encode('{}')), c.close()),
    });
    const init = { method: 'POST', headers, duplex: 'half' } as RequestInit;
    const chunked = await server.fetch('/v1/migrate/lite', { ...init, body: chunk });
    expect(chunked.status).toBe(411);
    const big = { files: [{ name: '001-t.sql', sql: `SELECT '${'x'.repeat(600 * 1024)}';` }] };
    const over = await migrate('lite', big);
    expect([over.status, over.error.code]).toEqual([429, 'BUSY']);
  });
});
