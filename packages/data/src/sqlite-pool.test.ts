import { describe, expect, it } from 'vitest';
import { type DbOutcome, type ExecutorOf } from '@agentage/extension/internal';
import { createSqlitePool, type PoolInput } from './sqlite-pool.js';

// The fake has no /proc entry: the memory read is fixed.
const QUIET = { status: () => ({ rss: () => 0, close: () => undefined }) };

// A fake process: each call waits until the test answers it; started lists the files in order.
const fake = () => {
  const started: string[] = [];
  const answers: (() => void)[] = [];
  let live = 0;
  const executor: ExecutorOf = (input) => {
    live++;
    return {
      pid: 1,
      call: () =>
        new Promise<DbOutcome>((done) => {
          started.push(`${input.ownerId}/${input.file}`);
          answers.push(() => done({ ok: true, value: null }));
        }),
      close: async () => void live--,
    };
  };
  return { executor, started, answers, live: () => live };
};

const input = (ext: string, file: string): PoolInput => ({
  dataDir: '/d',
  ownerId: ext,
  name: 'lite',
  mode: 'write',
  file,
});
const CALL = { op: 'all', sql: 'SELECT 1' } as const;
const tick = () => new Promise((r) => setImmediate(r));

describe('the SQLite process pool', () => {
  it('never runs more processes than the cap, busy ones included; then a short queue, then BUSY', async () => {
    const f = fake();
    const pool = createSqlitePool({
      ...QUIET,
      executor: f.executor,
      maxProcs: 2,
      queue: 1,
      callMs: 5000,
    });
    const calls = ['a', 'b', 'c'].map((file) => pool.call(input('x', file), CALL));
    await tick();
    expect([f.live(), f.started.length]).toEqual([2, 2]);
    expect(await pool.call(input('x', 'd'), CALL)).toMatchObject({ ok: false, code: 'BUSY' });
    f.answers[0]?.();
    await tick();
    expect([f.live(), f.started]).toEqual([2, ['x/a', 'x/b', 'x/c']]);
    f.answers.forEach((answer) => answer());
    await Promise.all(calls);
    await pool.close();
  });

  it('an extension past half of the processes waits behind another one that waits', async () => {
    const f = fake();
    const pool = createSqlitePool({ ...QUIET, executor: f.executor, maxProcs: 4, callMs: 5000 });
    const calls = ['a', 'b', 'c', 'd'].map((file) => pool.call(input('x', file), CALL));
    await tick();
    expect(f.live()).toBe(4);
    calls.push(pool.call(input('x', 'e'), CALL), pool.call(input('y', 'f'), CALL));
    await tick();
    f.answers[0]?.();
    await tick();
    expect(f.started.slice(4)).toEqual(['y/f']);
    f.answers[1]?.();
    await tick();
    expect(f.started.slice(4)).toEqual(['y/f', 'x/e']);
    expect(f.live()).toBe(4);
    f.answers.forEach((answer) => answer());
    await Promise.all(calls);
    await pool.close();
  });

  it('with two extensions declared, one cannot hold every process: the other starts at once', async () => {
    const f = fake();
    const options = { ...QUIET, executor: f.executor, maxProcs: 4, callMs: 5000, extensions: 2 };
    const pool = createSqlitePool(options);
    const files = Array.from({ length: 10 }, (_, at) => `a${at}`);
    const calls = files.map((file) => pool.call(input('x', file), CALL));
    await tick();
    expect(f.started).toEqual(['x/a0', 'x/a1', 'x/a2']);
    calls.push(pool.call(input('y', 'b0'), CALL));
    await tick();
    expect(f.started).toEqual(['x/a0', 'x/a1', 'x/a2', 'y/b0']);
    for (let at = 0; at < 14; at++) (f.answers[at]?.(), await tick());
    await Promise.all(calls);
    await pool.close();
  });

  it('two extensions at half each do not block each other', async () => {
    const f = fake();
    const pool = createSqlitePool({ ...QUIET, executor: f.executor, maxProcs: 2, callMs: 5000 });
    const calls = [input('x', 'a'), input('y', 'b')].map((i) => pool.call(i, CALL));
    await tick();
    calls.push(pool.call(input('x', 'c'), CALL), pool.call(input('y', 'd'), CALL));
    await tick();
    f.answers[0]?.();
    f.answers[1]?.();
    await tick();
    expect(f.started).toEqual(['x/a', 'y/b', 'x/c', 'y/d']);
    f.answers.forEach((answer) => answer());
    expect(await Promise.all(calls)).toMatchObject(Array(4).fill({ ok: true }));
    await pool.close();
  });

  it('calls on open handles of an extension at half wait behind another extension', async () => {
    const f = fake();
    const pool = createSqlitePool({ ...QUIET, executor: f.executor, maxProcs: 2, callMs: 5000 });
    const calls = ['a', 'b'].map((file) => pool.call(input('x', file), CALL));
    await tick();
    calls.push(pool.call(input('y', 'f'), CALL), pool.call(input('x', 'a'), CALL));
    await tick();
    f.answers[0]?.();
    await tick();
    expect(f.started).toEqual(['x/a', 'x/b', 'y/f']);
    f.answers.forEach((answer) => answer());
    await tick();
    f.answers.forEach((answer) => answer());
    await Promise.all(calls);
    await pool.close();
  });

  it('a waiting call gets BUSY after the call time; a dead process frees its slot at once', async () => {
    const f = fake();
    const pool = createSqlitePool({ ...QUIET, executor: f.executor, maxProcs: 1, callMs: 50 });
    const first = pool.call(input('x', 'a'), CALL);
    expect(await pool.call(input('x', 'b'), CALL)).toMatchObject({ code: 'BUSY' });
    expect(await first).toMatchObject({ code: 'TIMEOUT' });
    await tick();
    expect(pool.size()).toBe(0);
    await pool.close();
  });

  it('invalidate closes a busy handle after its call; the next call opens a new one', async () => {
    const f = fake();
    const pool = createSqlitePool({ ...QUIET, executor: f.executor, callMs: 5000 });
    const busy = pool.call(input('x', 'a'), CALL);
    await tick();
    await pool.invalidate(() => true);
    const next = pool.call(input('x', 'a'), CALL);
    await tick();
    expect([f.started.length, f.live()]).toEqual([1, 1]);
    f.answers[0]?.();
    await busy;
    await tick();
    f.answers[1]?.();
    await next;
    await pool.close();
  });
});
