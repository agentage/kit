import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { BUILT_MAIN as MAIN } from '../../extension/src/test-support/launch-spec.js';
import { forkLaunch } from './child.js';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import {
  fixturePackage,
  neighborPackage,
  setShare,
  visitorPackage,
} from './test-support/shared-fixture.js';

let h: Harness;
let stderr: MockInstance;
type Row = { id: string; state: string; error?: string };
type Outcome = { ok: boolean; value?: unknown };

const ask = async (id: string, path: string, key: string) =>
  ((await h.call('GET', `/api/${id}/${path}?key=${key}`)).body as { data: Outcome }).data;
const add = (dir: string) => h.call('POST', '/host/extensions', { source: dir });
const reload = (id: string) => h.call('POST', `/host/extensions/${id}/reload`, {});
const row = async (id: string) =>
  ((await h.call('GET', '/host/extensions')).body as { data: Row[] }).data.find((e) => e.id === id);
const failedStarts = (id: string) =>
  stderr.mock.calls.filter(([line]) => {
    const text = String(line);
    return text.includes('extension failed to start') && text.includes(`"id":"${id}"`);
  }).length;

beforeEach(async () => {
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  h = await startHarness({ launch: forkLaunch(MAIN) });
});
afterEach(async () => {
  await h.daemon.stop();
  vi.restoreAllMocks();
});

describe('a failed consumer is retried when its owner changes (D125)', { timeout: 60_000 }, () => {
  it('an owner reload that drops, then restores a setting share fails, then recovers it', async () => {
    const neighbor = await neighborPackage();
    await add(neighbor);
    await add(await visitorPackage());
    await setShare(neighbor, false);
    await reload('neighbor');
    expect(await row('visitor')).toMatchObject({
      state: 'failed',
      error: 'uses neighbor.greeting: neighbor does not share setting greeting',
    });
    await setShare(neighbor, true);
    await reload('neighbor');
    expect(await row('visitor')).toMatchObject({ state: 'running' });
    expect(await ask('visitor', 'setting', 'neighbor.greeting')).toEqual({ ok: true, value: 'hi' });
  });

  it('an owner installed after the consumer, removed and installed again', async () => {
    await add(await visitorPackage());
    const missing = 'uses neighbor.greeting: no extension neighbor is installed';
    expect(await row('visitor')).toMatchObject({ state: 'failed', error: missing });
    const neighbor = await neighborPackage();
    await add(neighbor);
    expect(await row('visitor')).toMatchObject({ state: 'running' });
    await h.call('DELETE', '/host/extensions/neighbor');
    expect(await row('visitor')).toMatchObject({ state: 'failed', error: missing });
    await add(neighbor);
    expect(await row('visitor')).toMatchObject({ state: 'running' });
  });

  it('a used secret set with the value API starts a consumer that failed on NO_VALUE', async () => {
    await add(await neighborPackage());
    const teller = await fixturePackage(
      'teller',
      { uses: { secrets: ['neighbor.token'] } },
      {
        'dist/api/index.js':
          "export const create = (ctx) => (ctx.secret('neighbor.token'), (q, s, n) => n());",
      }
    );
    // The first start keeps its row only when it works: the owner reload removes the value after.
    await h.call('PATCH', '/host/values', { secrets: { 'neighbor.token': 'tok-1' } });
    expect((await add(teller)).status).toBe(201);
    await h.call('PATCH', '/host/values', { secrets: { 'neighbor.token': null } });
    expect(await row('teller')).toMatchObject({ state: 'failed' });
    expect((await row('teller'))?.error).toContain(
      'secret neighbor.token: declared, but the host gave no value'
    );
    const res = await h.call('PATCH', '/host/values', { secrets: { 'neighbor.token': 'tok-2' } });
    const done = (res.body as { data: { restarted: Row[] } }).data;
    expect(done.restarted.map((r) => [r.id, r.state])).toEqual([
      ['neighbor', 'running'],
      ['teller', 'running'],
    ]);
  });

  it('a consumer failing for its own reason is retried at most once per owner event', async () => {
    const neighbor = await neighborPackage();
    await add(neighbor);
    const bug = "if (ctx.setting('neighbor.greeting') === 'boom') throw new Error('own bug');";
    await add(
      await fixturePackage(
        'crasher',
        { uses: { settings: ['neighbor.greeting'] } },
        {
          'dist/api/index.js': `export const create = (ctx) => { ${bug} return (q, s, n) => n(); };`,
        }
      )
    );
    await h.call('PATCH', '/host/values', { settings: { 'neighbor.greeting': 'boom' } });
    expect(await row('crasher')).toMatchObject({ state: 'failed' });
    expect(failedStarts('crasher')).toBe(1);
    await reload('neighbor');
    expect(failedStarts('crasher')).toBe(1);
    for (const [share, starts] of [
      [false, 2],
      [true, 3],
    ] as const) {
      await setShare(neighbor, share);
      await reload('neighbor');
      expect(failedStarts('crasher')).toBe(starts);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(failedStarts('crasher')).toBe(3);
    expect(await row('crasher')).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('own bug'),
    });
  });
});
