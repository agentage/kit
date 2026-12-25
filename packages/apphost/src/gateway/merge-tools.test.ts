import { describe, expect, it } from 'vitest';
import { GATEWAY_LIMITS } from './limits.js';
import { mergeTools } from './merge-tools.js';

const named = (...names: string[]) => names.map((name) => ({ name }));
const nameOfLength = (length: number) => 'alpha_'.padEnd(length, 'x');

describe('mergeTools', () => {
  it('orders parts by id and keeps the tool order of each part', () => {
    const parts = [
      { id: 'beta', tools: named('beta_z', 'beta_a') },
      { id: 'alpha-2', tools: named('alpha-2_x') },
      { id: 'alpha', tools: named('alpha_x') },
    ];
    const merged = mergeTools(parts);
    const expected = ['alpha_x', 'alpha-2_x', 'beta_z', 'beta_a'];
    expect(merged.tools.map((t) => t.name)).toEqual(expected);
    expect(mergeTools([...parts].reverse()).tools).toEqual(merged.tools);
    expect(parts.map((p) => p.id)).toEqual(['beta', 'alpha-2', 'alpha']);
    expect([...merged.owners]).toEqual([
      ['alpha_x', 'alpha'],
      ['alpha-2_x', 'alpha-2'],
      ['beta_z', 'beta'],
      ['beta_a', 'beta'],
    ]);
    expect(merged.rejected).toEqual([]);
  });

  it('passes the tool object itself, unknown fields included', () => {
    const tool = { name: 'alpha_x', inputSchema: { type: 'object' }, _meta: { later: [1] } };
    const before = structuredClone(tool);
    const [listed] = mergeTools([{ id: 'alpha', tools: [tool] }]).tools;
    expect(listed).toBe(tool);
    expect(tool).toEqual(before);
  });

  it.each([
    ['another extension', 'beta_x'],
    ['an id that only starts alike', 'alpha-2_x'],
    ['no separator', 'alphax'],
    ['no prefix', 'x'],
    ['another case', 'Alpha_x'],
    ['too long as well', `beta_${'x'.repeat(80)}`],
  ])('rejects a foreign name: %s', (_case, name) => {
    const merged = mergeTools([{ id: 'alpha', tools: named(name) }]);
    expect(merged.rejected).toEqual([{ id: 'alpha', name, reason: 'foreign_name' }]);
    expect(merged.tools).toEqual([]);
    expect(merged.owners.size).toBe(0);
  });

  it('takes a name of 64 characters and rejects one of 65', () => {
    const [fits, long] = [nameOfLength(64), nameOfLength(65)];
    const merged = mergeTools([{ id: 'alpha', tools: named(fits, long) }]);
    expect(merged.tools).toEqual(named(fits));
    expect(merged.rejected).toEqual([{ id: 'alpha', name: long, reason: 'long_name' }]);
  });

  it('keeps the first of two tools with one name', () => {
    const first = { name: 'alpha_x', title: 'first' };
    const second = { name: 'alpha_x', title: 'second' };
    const merged = mergeTools([{ id: 'alpha', tools: [first, second] }]);
    expect(merged.tools).toEqual([first]);
    expect(merged.rejected).toEqual([{ id: 'alpha', name: 'alpha_x', reason: 'duplicate' }]);
  });

  it.each([[undefined], [null], ['alpha_x'], [{}], [{ name: 7 }]])(
    'rejects %j as a tool and keeps the rest',
    (bad) => {
      const merged = mergeTools([{ id: 'alpha', tools: [bad, { name: 'alpha_x' }] }]);
      expect(merged.tools).toEqual(named('alpha_x'));
      expect(merged.rejected).toEqual([{ id: 'alpha', reason: 'malformed' }]);
    }
  );

  it.each([[undefined], [null], ['alpha_x'], [{ length: 1 }]])(
    'leaves out a part whose list is %j',
    (tools) => {
      const merged = mergeTools([
        { id: 'alpha', tools },
        { id: 'beta', tools: named('beta_x') },
      ]);
      expect(merged.tools).toEqual(named('beta_x'));
      expect(merged.rejected).toEqual([{ id: 'alpha', reason: 'malformed' }]);
    }
  );

  it('merges no parts to an empty list', () => {
    expect(mergeTools([])).toEqual({ tools: [], owners: new Map(), rejected: [] });
  });
});

it('the limits are those of the contract', () => {
  expect(GATEWAY_LIMITS).toEqual({
    nameChars: 64,
    listMs: 30_000,
    callMs: 120_000,
    viewMs: 3_000,
    viewKeepMs: 30_000,
    viewRetryMs: 5_000,
    viewSources: 64,
    viewHiddenTools: 512,
    bodyBytes: 1_048_576,
    answerBytes: 4_194_304,
  });
});
