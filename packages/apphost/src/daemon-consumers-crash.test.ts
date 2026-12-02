import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { BUILT_MAIN as MAIN } from '../../extension/src/test-support/launch-spec.js';
import { forkLaunch } from './child.js';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import { fixturePackage, neighborPackage, setShare } from './test-support/shared-fixture.js';

let h: Harness;
let stderr: MockInstance;
type Row = { id: string; state: string; error?: string };

const row = async (id: string) =>
  ((await h.call('GET', '/host/extensions')).body as { data: Row[] }).data.find((e) => e.id === id);
const exits = () =>
  stderr.mock.calls.filter(([line]) => {
    const text = String(line);
    return text.includes('"id":"quitter"') && /process exited|too many exits/.test(text);
  }).length;
const gaveUp = () =>
  vi.waitFor(async () => expect(await row('quitter')).toMatchObject({ state: 'failed' }), {
    timeout: 10_000,
  });

// Healthy at start, then exits on its own while the used greeting reads boom.
const QUITTER = `export const create = (ctx) => {
  if (ctx.setting('neighbor.greeting') === 'boom') setTimeout(() => process.exit(1), 300);
  return (q, s, n) => n();
};`;

beforeEach(async () => {
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  h = await startHarness({ launch: forkLaunch(MAIN), crashLimit: 2, backoffMs: [50] });
});
afterEach(async () => {
  await h.daemon.stop();
  vi.restoreAllMocks();
});

describe('a consumer that gave up after crashes, then its owner changes', () => {
  it('gets one start per owner event; its exits are not reset', { timeout: 60_000 }, async () => {
    const neighbor = await neighborPackage();
    await h.call('POST', '/host/extensions', { source: neighbor });
    const quitter = { uses: { settings: ['neighbor.greeting'] } };
    const dir = await fixturePackage('quitter', quitter, { 'dist/api/index.js': QUITTER });
    await h.call('POST', '/host/extensions', { source: dir });
    await h.call('PATCH', '/host/values', { settings: { 'neighbor.greeting': 'boom' } });
    await gaveUp();
    expect(exits()).toBe(2);
    await setShare(neighbor, false);
    await h.call('POST', '/host/extensions/neighbor/reload', {});
    await setShare(neighbor, true);
    await h.call('POST', '/host/extensions/neighbor/reload', {});
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await gaveUp();
    expect(exits()).toBe(3);
    expect((await row('quitter'))?.error).toMatch(/^exited 2 times/);
  });
});
