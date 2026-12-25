import { describe, expect, it, vi } from 'vitest';
import { cloudLog } from '../cloud-host.js';
import { createCallerViews, isVisible, seenBy, type Visibility } from './caller-view.js';

const seen = (id: string, ...hiddenTools: string[]): Visibility =>
  new Map([[id, { on: true, hiddenTools }]]);

it('shows a tool of an extension that is on, except the hidden ones', () => {
  const view = new Map([...seen('alpha', 'alpha_y'), ['beta', { on: false, hiddenTools: [] }]]);
  const shown = (id: string, tool: string) => isVisible(view, id, tool);
  expect([shown('alpha', 'alpha_x'), shown('alpha', 'alpha_y')]).toEqual([true, false]);
  expect([shown('beta', 'beta_x'), shown('constructor', 'x')]).toEqual([false, false]);
});

describe('the kept view of one caller', () => {
  it('is read once in 30 s, also by requests at the same time, and never for another caller', async () => {
    let now = 0;
    const views = createCallerViews(() => now);
    const one = vi.fn(async () => seen('alpha'));
    const two = vi.fn(async () => seen('beta'));
    await Promise.all([views('c1', one), views('c1', one)]);
    expect(await views('c2', two)).toEqual(seen('beta'));
    now = 29_999;
    expect(await views('c1', one)).toEqual(seen('alpha'));
    expect(one).toHaveBeenCalledTimes(1);
    now = 30_000;
    await views('c1', one);
    expect(one).toHaveBeenCalledTimes(2);
  });

  it('after a failed read is the last good one of that caller, asked again after 5 s', async () => {
    let now = 0;
    const views = createCallerViews(() => now);
    const fails = vi.fn(async () => undefined);
    await views('c1', async () => seen('alpha'));
    for (now = 30_000; now <= 40_000; now += 5_000)
      expect(await views('c1', fails)).toEqual(seen('alpha'));
    expect(fails).toHaveBeenCalledTimes(3);
    expect(await views('c2', fails)).toBeUndefined();
    now = 45_000;
    expect(await views('c1', async () => seen('beta'))).toEqual(seen('beta'));
  });

  it('is asked again at once when the failure cost no wait', async () => {
    const views = createCallerViews(() => 0);
    expect(await views('c1', async () => undefined, 0)).toBeUndefined();
    expect(await views('c1', async () => seen('alpha'))).toEqual(seen('alpha'));
  });

  it('drops the oldest views over the total size, never a last good one below it', async () => {
    let now = 0;
    const views = createCallerViews(() => now, 250);
    const big = () => vi.fn(async () => seen('alpha', 'x'.repeat(50)));
    const fails = async () => undefined;
    const [first, second] = [big(), big()];
    await views('c1', first);
    await views('c2', second);
    now = 30_000;
    // Not in time order now: c1 is the newest one, and ends first.
    expect(await views('c1', fails)).toEqual(seen('alpha', 'x'.repeat(50)));
    await views('c3', big());
    now = 24 * 3_600_000;
    expect(await views('c2', fails)).toBeUndefined();
    expect(await views('c1', fails)).toEqual(seen('alpha', 'x'.repeat(50)));
  });

  it('drops the oldest caller over 1000', async () => {
    const views = createCallerViews(() => 0);
    const read = vi.fn(async () => seen('alpha'));
    for (let i = 0; i <= 1000; i++) await views(`c${i}`, read);
    await views('c1000', read);
    expect(read).toHaveBeenCalledTimes(1001);
    await views('c0', read);
    expect(read).toHaveBeenCalledTimes(1002);
  });
});

describe('the answer of the view extension', () => {
  const ALL = seen('alpha');
  const ON = { on: true, hiddenTools: [] };
  const ask = (answer: unknown, token: () => Promise<string | undefined> = async () => 'tok') => {
    const lines: string[] = [];
    const view = {
      id: 'eye',
      known: new Set(['alpha', 'beta', 'eye']),
      views: createCallerViews(),
      ask: async () => answer,
    };
    const log = cloudLog('0.0.0', (line) => lines.push(line));
    const caller = { key: 'k', sub: () => undefined, tokenOf: token };
    return {
      lines,
      got: seenBy({ sources: ['alpha'], view, log }, caller).then(({ good }) => good),
    };
  };
  const of = (sources: unknown) => ({ success: true, data: { sources } });

  it('opens an id that no source names, but only one of this installation', async () => {
    const { got } = ask(of({ beta: ON, gamma: ON }));
    expect(await got).toEqual(seen('beta'));
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => `x${i}`);
  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['no envelope', { sources: { beta: ON } }],
    ['an error', { success: false, data: { sources: { beta: ON } } }],
    ['another shape', of({ beta: { on: 'yes', hiddenTools: [] } })],
    ['65 ids', of(Object.fromEntries(many(65).map((id) => [id, ON])))],
    ['513 hidden tools', of({ beta: { on: true, hiddenTools: many(513) } })],
  ])('is not used when it is %s: there is no good view, one warn line', async (_name, answer) => {
    const { got, lines } = ask(answer);
    expect(await got).toBeUndefined();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('mcp view not read');
    expect(lines[0]).not.toContain('tok');
  });

  it('is taken at the limits', async () => {
    const ids = Object.fromEntries(many(63).map((id) => [id, ON]));
    const { got } = ask(of({ ...ids, beta: { on: true, hiddenTools: many(512) } }));
    expect([...((await got) ?? []).keys()]).toEqual(['beta']);
  });

  it('is not asked for with no token: refused is quiet, a failed exchange is a warn line', async () => {
    const refused = ask(of({ beta: ON }), async () => undefined);
    expect([await refused.got, refused.lines]).toEqual([ALL, []]);
    const failed = ask(of({ beta: ON }), async () => Promise.reject(new Error('auth is down')));
    expect(await failed.got).toBeUndefined();
    expect(failed.lines.join('')).toContain('no_token');
  });
});
