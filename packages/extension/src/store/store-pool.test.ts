import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFailure } from '../envelope/envelope.js';
import {
  done,
  errorReply,
  fakePostgres,
  type Answer,
  type FakePg,
} from '../test-support/fake-postgres.js';
import { recordedLog } from '../test-support/http.js';
import { createStore, type PoolStore } from './store.js';

const settle = (promise: Promise<unknown>) => {
  const state = { done: false, value: promise.catch((err: unknown) => err) };
  void state.value.finally(() => {
    state.done = true;
  });
  return state;
};

let pg: FakePg | undefined;
let store: PoolStore | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await store?.end();
  await pg?.close();
  store = undefined;
  pg = undefined;
});

const open = async (answer?: Answer) => {
  pg = await fakePostgres(answer);
  const logged = recordedLog();
  store = createStore(pg.env, logged.log);
  return { pg, store, lines: logged.lines };
};

const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

describe('createStore on the wire', () => {
  it('asks for a 10 s statement timeout and passes a failing query through untouched', async () => {
    const bad = () => errorReply('42601', 'syntax error at or near "selec"');
    const { pg, store, lines } = await open(bad);
    const err = await store.query('selec 1').catch((e: unknown) => e);
    expect(isFailure(err)).toBe(false);
    expect(err).toMatchObject({ code: '42601', message: 'syntax error at or near "selec"' });
    expect(await pg.startup).toMatchObject({
      user: 'u',
      database: 'db',
      statement_timeout: '10000',
    });
    expect(lines).toEqual([]);
  });

  it('a query left unanswered fails 2 s past the statement timeout, as UNAVAILABLE', async () => {
    const { pg, store, lines } = await open(() => undefined);
    fakeClock();
    const result = settle(store.query('select 1'));
    expect(await pg.queried).toBe('select 1');
    await vi.advanceTimersByTimeAsync(11_999);
    expect(result.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result.value).toMatchObject({ code: 'UNAVAILABLE', status: 503 });
    expect(lines).toMatchObject([{ level: 'warn', reason: 'Query read timeout' }]);
  });

  it('gives a server that never ends the handshake 5 s, then UNAVAILABLE', async () => {
    const { pg, store, lines } = await open();
    fakeClock();
    const result = settle(store.query('select 1'));
    await pg.startup;
    await vi.advanceTimersByTimeAsync(4_999);
    expect(result.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result.value).toMatchObject({ code: 'UNAVAILABLE', status: 503 });
    const reason = 'Connection terminated due to connection timeout';
    expect(lines).toMatchObject([{ level: 'warn', msg: 'store unavailable', reason }]);
  });

  it('a transaction commits; a client whose rollback failed is destroyed', async () => {
    const { pg, store } = await open((sql) =>
      sql === 'rollback' ? errorReply('XX000', 'no') : done
    );
    expect(await store.transaction(async () => 'kept')).toBe('kept');
    const fails = store.transaction(async () => {
      throw new Error('in fn');
    });
    await expect(fails).rejects.toThrow('in fn');
    expect(await store.transaction(async () => 'again')).toBe('again');
    expect(pg.seen).toEqual([
      'begin',
      'commit',
      'reset role',
      'begin',
      'rollback',
      'begin',
      'commit',
      'reset role',
    ]);
    expect(pg.connections()).toBe(2);
  });

  it('a connection dropped between two queries rejects the call and the client is not reused', async () => {
    const { pg, store } = await open(() => done);
    const dropped = store.transaction(async () => {
      pg.drop();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(await dropped.catch((e: unknown) => e)).toBeInstanceOf(Error);
    expect(await store.transaction(async () => 'next')).toBe('next');
    expect(pg.seen.filter((sql) => sql === 'begin')).toHaveLength(2);
  });
});
