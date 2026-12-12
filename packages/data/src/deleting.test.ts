import { join, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDeleting } from './deleting.js';
import { type PoolInput } from './pool-slots.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';
import { until } from './test-support/until.js';

const PUT = { op: 'run', sql: 'INSERT INTO t (body) VALUES (?)', params: ['mine'] };
const ALL = { op: 'all', sql: 'SELECT body FROM t' };

describe('a user that is being deleted', () => {
  const poolOf = (held: () => number) => ({ invalidate: async () => undefined, held });

  it('is released when the command dies: the time limit ends the refusal', async () => {
    const users = createDeleting(
      poolOf(() => 0),
      '/data',
      { ttlMs: 120, waitMs: 500 }
    );
    expect(() => users.guard('alice')).not.toThrow();
    await users.close('alice');
    expect(() => users.guard('alice')).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    expect(() => users.guard('bob')).not.toThrow();
    await new Promise((done) => setTimeout(done, 200));
    expect(users.is('alice')).toBe(false);
  });

  it('closes in passes until the last handle is gone, and is an error when one stays', async () => {
    let held = 1;
    const users = createDeleting(
      poolOf(() => held),
      '/data',
      { ttlMs: 60_000, waitMs: 500 }
    );
    const closing = users.close('alice');
    // The user is refused from the first moment, so no call opens a handle under the delete.
    expect(() => users.guard('alice')).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    setTimeout(() => (held = 0), 120);
    await closing;
    held = 1;
    await expect(users.close('alice')).rejects.toThrow(
      'the handles of user alice are still in use'
    );
    expect(users.is('alice')).toBe(true);
    users.release('alice');
    expect(users.is('alice')).toBe(false);
  });

  it('waits for a call in flight, and the user is refused from the first moment', async () => {
    const users = createDeleting(
      poolOf(() => 0),
      '/data',
      { ttlMs: 60_000, waitMs: 2_000 }
    );
    let end: () => void = () => undefined;
    const call = users.track('alice', () => new Promise<void>((done) => (end = done)));
    let closed = false;
    const closing = users.close('alice').then(() => void (closed = true));
    await new Promise((done) => setTimeout(done, 200));
    expect(closed).toBe(false);
    await expect(users.track('alice', async () => 1)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    end();
    await Promise.all([call, closing]);
    expect(closed).toBe(true);
  });

  it('is an error when a call is still in flight at the end of the time, and a failed call is counted out', async () => {
    const users = createDeleting(
      poolOf(() => 0),
      '/data',
      { ttlMs: 60_000, waitMs: 300 }
    );
    void users.track('alice', () => new Promise<void>(() => undefined));
    await expect(users.close('alice')).rejects.toThrow('calls of user alice are still running');
    await expect(users.track('bob', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await users.close('bob');
  });

  it('refuses a name that is not a user id', async () => {
    const users = createDeleting(
      poolOf(() => 0),
      '/data'
    );
    for (const bad of ['_global', '_migrations', '..', 'a/b', '', 'x'.repeat(65)])
      await expect(users.close(bad)).rejects.toThrow('is not a user id');
    for (const fine of ['alice', 'u_1', 'a-b_C9']) await users.close(fine);
  });
});

describe.runIf(SQLITE_TESTS)('a user that the operator deletes, in the data service', () => {
  let s: Awaited<ReturnType<typeof sqlServer>>;
  const sql = () => sqlOn(() => s.server);
  const handlesOf = (sub: string) => (input: PoolInput) =>
    input.file.startsWith(`${join(s.dataDir, sub)}${sep}`);

  beforeAll(async () => {
    s = await sqlServer();
    for (const sub of ['user-1', 'user-2']) {
      seed(s.dataDir, sub);
      await sql()(await as(sub), 'lite', PUT);
    }
  });
  afterAll(() => s.close());

  it('loses its handles; its calls are UNAVAILABLE until the release, and another user notices nothing', async () => {
    await s.deleting.close('user-1');
    expect(s.pool.held(handlesOf('user-1'))).toBe(0);
    expect(s.pool.held(handlesOf('user-2'))).toBe(1);
    expect(await sql()(await as('user-1'), 'lite', ALL)).toMatchObject({
      status: 503,
      error: {
        code: 'UNAVAILABLE',
        message:
          'the data of user user-1 is not available during an operator command; try again later',
      },
    });
    expect((await sql()(await as('user-2'), 'lite', ALL)).data).toEqual([{ body: 'mine' }]);
    // The close removes nothing: after the release the rows are still there.
    s.deleting.release('user-1');
    expect(await sql()(await as('user-1'), 'lite', ALL)).toMatchObject({
      status: 200,
      data: [{ body: 'mine' }],
    });
  });

  it('waits for a call of the user that runs: the call ends well, then the handle goes', async () => {
    const slow = {
      op: 'get',
      sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 2000000) SELECT count(*) AS n FROM c',
    };
    // A user with no handle yet: its first handle is there once the call passed the guard of the route. No clock.
    seed(s.dataDir, 'user-3');
    const order: string[] = [];
    const call = sql()(await as('user-3'), 'lite', slow).then((got) => (order.push('call'), got));
    await until(() => s.pool.held(handlesOf('user-3')) === 1);
    const closing = s.deleting.close('user-3').then(() => void order.push('close'));
    const [got] = await Promise.all([call, closing]);
    // The handle goes when the query ends, before its answer reaches this test: so the close can end first.
    expect([order.slice().sort(), got.status, s.pool.held(handlesOf('user-3'))]).toEqual([
      ['call', 'close'],
      200,
      0,
    ]);
    s.deleting.release('user-3');
  });
});
