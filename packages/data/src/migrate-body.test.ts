import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DbOutcome, type ExecutorOf, type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { migrateOn, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';
import { SERVICE_HEADER } from './keys.js';
import { until } from './test-support/until.js';

const gates: (() => void)[] = [];
// A worker whose answer waits for the test: a validation that is slow.
const slow: ExecutorOf = () => ({
  pid: 1,
  call: () => new Promise<DbOutcome>((done) => gates.push(() => done({ ok: true, value: null }))),
  close: async () => undefined,
});
const file = (n: number) => ({ name: `00${n}-t.sql`, sql: `CREATE TABLE t${n} (id INTEGER);` });
const set = (n: number) => ({ files: Array.from({ length: n }, (_, at) => file(at + 1)) });
// The call is in the worker once its gate is queued.
const inWorker = (n: number) => until(() => gates.length === n);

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
    await inWorker(1);
    // Whichever of these two reaches the route last is the third in flight; the other waits behind the first.
    const rest = [migrate('lite', set(2)), migrate('lite', set(3))];
    const first = await Promise.race(rest.map((call, at) => call.then((reply) => ({ reply, at }))));
    expect([first.reply.status, first.reply.error.code]).toEqual([429, 'BUSY']);
    gates[0]?.();
    await inWorker(2);
    gates[1]?.();
    const waited = await rest[1 - first.at];
    expect([(await one).status, waited?.status]).toEqual([200, 200]);
    const next = migrate('lite', set(4));
    await inWorker(3);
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
