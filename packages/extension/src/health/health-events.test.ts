import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLog } from '../log/log.js';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { API_MANIFEST, SHA } from '../test-support/packages.js';
import { createPartApp } from '../server/app.js';
import { CHECKS_EVENT_MS, createHealthHandler, type HealthCheck } from './health.js';

const BUILD = { commit: SHA, buildTime: '2026-11-09T22:00:00Z' };
const BASE = { extension: 'probe', part: 'api', version: '0.1.0', build: BUILD } as const;
const MINUTE = 60_000;
let served: Served | undefined;

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(async () => {
  vi.useRealTimers();
  await served?.close();
  served = undefined;
});

const probed = (checks: Record<string, HealthCheck>) => {
  const recorded = recordedLog();
  const handler = createHealthHandler({ ...BASE, checks, log: recorded.log });
  const req = { socket: { localAddress: '127.0.0.1' } };
  const res = { setHeader: () => undefined, status: () => ({ json: () => undefined }) };
  const probe = () => handler(req as never, res as never, () => undefined);
  const rows = () => recorded.lines.filter((line) => line['event.name'] === 'health.checks');
  return { probe, rows, lines: recorded.lines };
};

describe('the health.checks event', () => {
  it('a process that starts degraded sends its checks on the first probe', async () => {
    const { probe, lines } = probed({ store: async () => 'degraded', auth: async () => 'ok' });
    await probe();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      kind: 'event',
      level: 'info',
      msg: 'health.checks degraded',
      fields: {
        'event.name': 'health.checks',
        'agentage.health.status': 'degraded',
        'agentage.health.checks': ['auth=ok', 'store=degraded'],
      },
    });
  });

  it('sends again after 5 minutes with the states of that probe, not before', async () => {
    let status: 'ok' | 'unavailable' = 'ok';
    const { probe, rows } = probed({ store: async () => status });
    await probe();
    status = 'unavailable';
    vi.advanceTimersByTime(CHECKS_EVENT_MS - 1);
    await probe();
    expect(rows()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await probe();
    expect(rows().map((r) => r['agentage.health.checks'])).toEqual([
      ['store=ok'],
      ['store=unavailable'],
    ]);
  });

  it('sends at most 300 events in a day of probes each 10 s', async () => {
    const { probe, rows } = probed({ store: async () => 'ok' });
    for (let at = 0; at < 24 * 60 * MINUTE; at += 10_000) {
      await probe();
      vi.advanceTimersByTime(10_000);
    }
    expect(rows()).toHaveLength(288);
  });

  it('carries names and states only: no error text, no address; a name like a secret keeps its state', async () => {
    const { probe, rows, lines } = probed({
      store: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.1.7:5432 db.internal')),
      'signing-key': async () => 'postgres://10.0.1.7' as never,
      'job:sweep': async () => 'ok',
    });
    await probe();
    expect(JSON.stringify(lines)).not.toMatch(/ECONNREFUSED|10\.0\.1\.7|db\.internal|postgres/);
    expect(Object.keys(rows()[0]?.['fields'] as object).sort()).toEqual([
      'agentage.health.checks',
      'agentage.health.status',
      'event.name',
    ]);
    expect(rows()[0]?.['agentage.health.checks']).toEqual([
      'job:sweep=ok',
      'signing-key=unavailable',
      'store=unavailable',
    ]);
  });

  it('a log that cannot write leaves /health at 200, and discovery names no check', async () => {
    const write = vi.fn(() => {
      throw new Error('no receiver');
    });
    const log = createLog({ extension: 'probe', part: 'api' }, write);
    const checks = { 'marker-check': async () => 'ok' as const };
    const mount = () => undefined;
    const options = { pkg: API_MANIFEST, build: BUILD, log, checks, mount };
    served = await serveApp(createPartApp({ ...options, part: 'api' }));
    const res = await fetch(`${served.url}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { checks: { 'marker-check': 'ok' } } });
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    const doc = await fetch(`${served.url}/.well-known/agentage-extension.json`);
    expect(await doc.text()).not.toContain('marker-check');
  });
});
