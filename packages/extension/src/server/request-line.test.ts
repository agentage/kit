import { Router } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fail } from '../envelope/envelope.js';
import { API_MANIFEST, SHA } from '../test-support/packages.js';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { createApiApp } from './app.js';

const routes = (): Router => {
  const router = Router();
  router.get('/items/:id', (req, res) => void res.json({ success: true, data: req.params }));
  router.get('/missing/:id', () => {
    throw fail('NOT_FOUND', 'No such item');
  });
  router.get('/boom', () => {
    throw new Error('driver down');
  });
  return router;
};

let served: Served | undefined;
afterEach(() => served?.close());

const start = async () => {
  const recorded = recordedLog();
  const app = createApiApp({
    pkg: API_MANIFEST,
    build: { commit: SHA, buildTime: '2026-11-08T00:00:00Z' },
    router: routes(),
    log: recorded.log,
  });
  served = await serveApp(app);
  const { url } = served;
  const get = (path: string) =>
    fetch(`${url}${path}`, { headers: { agcid: '128f1c5b806b5e5f05e49675aa8a9a10' } });
  const requests = () => recorded.lines.filter((line) => line['kind'] === 'http');
  return { get, requests, lines: recorded.lines };
};

// finish fires after the client has the answer: wait for the line, never a fixed sleep.
const WAIT = { timeout: 5_000, interval: 10 };

describe('request line', () => {
  it('writes one line per request at a level by status class, with the route template', async () => {
    const { get, requests } = await start();
    await get('/api/probe/items/usr_42?token=secret-query');
    await get('/api/probe/missing/7');
    await get('/api/probe/boom');
    await get('/api/probe/users/9/nope');
    await vi.waitFor(() => expect(requests()).toHaveLength(4), WAIT);
    const fields = requests().map((line) => [
      ...[line['level'], line['http.route'], line['http.response.status_code']],
      ...[line['http.request.method'], line['error.type']],
    ]);
    expect(fields).toEqual([
      ['info', '/api/probe/items/:id', 200, 'GET', undefined],
      ['warn', '/api/probe/missing/:id', 404, 'GET', undefined],
      ['error', '/api/probe/boom', 500, 'GET', 'Error'],
      ['warn', '(unmatched)', 404, 'GET', undefined],
    ]);
    expect(requests()[0]).toMatchObject({
      agcid: '128f1c5b806b5e5f05e49675aa8a9a10',
      extension: 'probe',
      msg: 'GET /api/probe/items/:id 200',
    });
    expect(typeof requests()[0]?.['agentage.duration_ms']).toBe('number');
  });

  it('never logs the raw URL, a query string or an id, and carries no err', async () => {
    const { get, requests, lines } = await start();
    await get('/api/probe/items/usr_42?token=secret-query');
    await get('/api/probe/boom');
    await vi.waitFor(() => expect(requests()).toHaveLength(2), WAIT);
    const text = JSON.stringify(requests());
    expect(text).not.toMatch(/secret-query|usr_42|token/);
    expect(requests().every((line) => !('exception.stacktrace' in line))).toBe(true);
    const errors = lines.filter((line) => line['kind'] === 'error');
    expect(errors.map((line) => [line['msg'], line['agentage.where']])).toEqual([
      ['Error: driver down', '/api/probe/boom'],
    ]);
  });

  it('writes no request line for /health, only its checks event', async () => {
    const { get, lines, requests } = await start();
    expect((await get('/health')).status).toBe(200);
    // A later request's line comes after any line /health would write.
    await get('/api/probe/items/1');
    await vi.waitFor(() => expect(requests()).toHaveLength(1), WAIT);
    const written = lines.map((line) => line['event.name'] ?? line['http.route']);
    expect(written).toEqual(['health.checks', '/api/probe/items/:id']);
  });

  it('an absurd agcid, x-client, agsid or traceparent never reaches a line unbounded', async () => {
    const { requests } = await start();
    const send = (headers: Record<string, string>) =>
      fetch(`${served?.url}/api/probe/items/1`, { headers });
    const big = 'a'.repeat(10_000);
    await send({ agcid: big });
    // Other control characters never pass: the HTTP parser answers 400 before the kit.
    await send({ 'x-client': `ob\tsid\tian${'x'.repeat(10_000)}` });
    await send({ agsid: `\t${'s'.repeat(8_000)}`, traceparent: `00-${big.slice(4_000)}-01` });
    await vi.waitFor(() => expect(requests()).toHaveLength(3), WAIT);
    const [first, second, third] = requests();
    expect(requests()).toHaveLength(3);
    expect(first?.['agcid']).toMatch(/^[0-9a-f]{12}7[0-9a-f]{19}$/);
    expect(second?.['client']).toBe(`obsidian${'x'.repeat(56)}`);
    expect(String(third?.['session'])).toMatch(/^s{128}$/);
    expect(requests().every((line) => JSON.stringify(line).length < 2000)).toBe(true);
  });
});
