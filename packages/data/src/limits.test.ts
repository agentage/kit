import { EventEmitter } from 'node:events';
import express, { type Request, type Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler, REQUEST_CAPS, startOn } from '@agentage/extension/internal';
import { dataLog } from './app.js';
import { holdSlot, inFlight, jsonBody, SERVICE_LIMITS, sqlCallOf } from './limits.js';
import { until } from './test-support/until.js';

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as { code: string }).code;
  }
  return undefined;
};

describe('sqlCallOf (spec 3.2, 3.5)', () => {
  it('decodes params of a call and of each step', () => {
    const call = sqlCallOf({ op: 'all', sql: 'select ?', params: [{ $bigint: '7' }] });
    expect(call).toEqual({ op: 'all', sql: 'select ?', params: [7n] });
    const steps = [{ sql: 'x', params: { a: null } }];
    expect(sqlCallOf({ op: 'batch', steps })).toEqual({ op: 'batch', steps });
  });

  it('refuses over 999 params and 10000 steps as TOO_LARGE, a bad shape as a 400', () => {
    const params = Array.from({ length: REQUEST_CAPS.maxParams + 1 }, () => 1);
    expect(refusal(() => sqlCallOf({ op: 'run', sql: 'x', params }))).toBe('TOO_LARGE');
    const steps = Array.from({ length: REQUEST_CAPS.maxSteps + 1 }, () => ({ sql: 'x' }));
    expect(refusal(() => sqlCallOf({ op: 'batch', steps }))).toBe('TOO_LARGE');
    for (const body of [{ op: 'drop' }, { op: 'run', id: 1 }, { op: 'batch', steps: [{}] }])
      expect(refusal(() => sqlCallOf(body))).toBe('VALIDATION_ERROR');
  });
});

describe('the value cap', () => {
  it('refuses a text or bytes value over the SQLite length limit as TOO_LARGE, at the limit it passes', () => {
    const n = SERVICE_LIMITS.length;
    const bytes = (size: number) => ({ $bytes: Buffer.alloc(size).toString('base64') });
    const call = (value: unknown) => () => sqlCallOf({ op: 'run', sql: 'x', params: [value] });
    expect(refusal(call('x'.repeat(n + 1)))).toBe('TOO_LARGE');
    expect(refusal(call(bytes(n + 1)))).toBe('TOO_LARGE');
    expect(
      refusal(() => sqlCallOf({ op: 'batch', steps: [{ sql: 'x', params: { a: 'é'.repeat(n) } }] }))
    ).toBe('TOO_LARGE');
    expect([refusal(call('x'.repeat(n))), refusal(call(bytes(n)))]).toEqual([undefined, undefined]);
  });
});

describe('the server limits', () => {
  it('refuses a body over 8 MiB with TOO_LARGE and the 33rd call in flight with BUSY', async () => {
    const app = express();
    const hold: (() => void)[] = [];
    app.use((_req, res, next) => void ((res.locals['dataCaller'] = { service: 's' }), next()));
    app.use('/b', jsonBody);
    app.post('/b', (_req, res) => void res.json({}));
    app.get('/w', inFlight(2), (_req, res) => void hold.push(() => res.json({})));
    app.use(errorHandler(dataLog('0.0.0')));
    const server = await startOn(app);
    const big = JSON.stringify({ sql: 'x'.repeat(REQUEST_CAPS.maxBytes) });
    const post = { method: 'POST', headers: { 'content-type': 'application/json' } };
    const res = await server.fetch('/b', { ...post, body: big });
    const { error } = (await res.json()) as { error: { code: string } };
    expect([res.status, error.code]).toEqual([413, 'TOO_LARGE']);
    const open = [server.fetch('/w'), server.fetch('/w')];
    await until(() => hold.length === 2);
    const busy = await server.fetch('/w');
    expect([busy.status, busy.headers.get('retry-after')]).toEqual([429, '30']);
    hold.forEach((answer) => answer());
    await Promise.all(open);
    const again = server.fetch('/w');
    await until(() => hold.length === 3);
    hold[2]?.();
    expect((await again).status).toBe(200);
    await server.close();
  });
});

const gate = () => {
  let open = () => {};
  return { done: new Promise<void>((r) => (open = r)), open: () => open() };
};

describe('the in-flight slot', () => {
  it('stays taken when the client aborts, until the call ends', async () => {
    const app = express();
    const [work, inside, gone, after] = [gate(), gate(), gate(), gate()];
    app.use((_req, res, next) => void ((res.locals['dataCaller'] = { service: 's' }), next()));
    app.get('/w', inFlight(1), async (_req, res) => {
      inside.open();
      res.once('close', gone.open);
      await holdSlot(res, () => work.done);
      after.open();
      if (!res.closed) res.json({});
    });
    app.use(errorHandler(dataLog('0.0.0')));
    const server = await startOn(app);
    const abort = new AbortController();
    const aborted = server.fetch('/w', { signal: abort.signal }).catch(() => 'aborted');
    await inside.done;
    abort.abort();
    expect(await aborted).toBe('aborted');
    await gone.done;
    expect((await server.fetch('/w')).status).toBe(429);
    work.open();
    await after.done;
    expect((await server.fetch('/w')).status).toBe(200);
    await server.close();
  });
});

describe('the in-flight slot of queued work', () => {
  it('is not freed by a timer while the work is still running', async () => {
    vi.useFakeTimers();
    try {
      const mock = () =>
        Object.assign(new EventEmitter(), {
          locals: { dataCaller: { service: 's' } },
          closed: false,
        });
      const [first, second] = [mock(), mock()] as unknown as [Response, Response];
      const gate = inFlight(1);
      gate({} as Request, first, () => undefined);
      let end = () => {};
      const held = holdSlot(first, () => new Promise<void>((done) => (end = done)));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(() => gate({} as Request, second, () => undefined)).toThrow(/in flight/);
      end();
      await held;
      expect(() => gate({} as Request, second, () => undefined)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});
