import { describe, expect, it } from 'vitest';
import { enabledMapOf, isEnabled, visibleRows } from './enabled-rule.js';

const row = (id: string, shell?: 'extensions'[]) => ({ id, app: { ...(shell && { shell }) } });

describe('the rule of "on for this user"', () => {
  it('reads only boolean choices of the shell document', () => {
    expect(enabledMapOf(undefined)).toEqual({});
    expect(enabledMapOf({ enabled: [] })).toEqual({});
    expect(enabledMapOf({ enabled: 'x' })).toEqual({});
    expect(enabledMapOf({ enabled: { a: false, b: true, c: 'no', d: null } })).toEqual({
      a: false,
      b: true,
    });
  });

  it('no entry is on; false hides; the manager of the switches is never hidden', () => {
    expect(isEnabled(row('memory'), {})).toBe(true);
    expect(isEnabled(row('memory'), { memory: true })).toBe(true);
    expect(isEnabled(row('memory'), { memory: false })).toBe(false);
    expect(isEnabled(row('marketplace', ['extensions']), { marketplace: false })).toBe(true);
    expect(isEnabled(row('marketplace'), { marketplace: false })).toBe(false);
    expect(isEnabled(row('store', ['extensions']), { store: false })).toBe(true);
    const rows = [row('a'), row('b'), row('marketplace', ['extensions'])];
    expect(visibleRows(rows, { a: false, marketplace: false }).map((r) => r.id)).toEqual([
      'b',
      'marketplace',
    ]);
  });
});
