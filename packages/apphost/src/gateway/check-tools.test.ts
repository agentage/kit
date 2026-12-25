import { describe, expect, it } from 'vitest';
import { checkTools } from './check-tools.js';
import { GATEWAY_LIMITS } from './limits.js';

const named = (...names: string[]) => names.map((name) => ({ name }));
const nameOfLength = (length: number) => 'alpha_'.padEnd(length, 'x');

describe('checkTools', () => {
  it('passes the tool object itself, unknown fields included', () => {
    const tool = { name: 'alpha_x', inputSchema: { type: 'object' }, _meta: { later: [1] } };
    const before = structuredClone(tool);
    const [listed] = checkTools('alpha', [tool]).tools;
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
    const checked = checkTools('alpha', named(name));
    expect(checked.rejected).toEqual([{ name, reason: 'foreign_name' }]);
    expect(checked.tools).toEqual([]);
  });

  it('takes a name of 64 characters and rejects one of 65', () => {
    const [fits, long] = [nameOfLength(64), nameOfLength(65)];
    const checked = checkTools('alpha', named(fits, long));
    expect(checked.tools).toEqual(named(fits));
    expect(checked.rejected).toEqual([{ name: long, reason: 'long_name' }]);
  });

  it('keeps the first of two tools with one name', () => {
    const first = { name: 'alpha_x', title: 'first' };
    const second = { name: 'alpha_x', title: 'second' };
    const checked = checkTools('alpha', [first, second]);
    expect(checked.tools).toEqual([first]);
    expect(checked.rejected).toEqual([{ name: 'alpha_x', reason: 'duplicate' }]);
  });

  it.each([[undefined], [null], ['alpha_x'], [{}], [{ name: 7 }]])(
    'rejects %j as a tool and keeps the rest',
    (bad) => {
      const checked = checkTools('alpha', [bad, { name: 'alpha_x' }]);
      expect(checked.tools).toEqual(named('alpha_x'));
      expect(checked.rejected).toEqual([{ reason: 'malformed' }]);
    }
  );
});

it('the limits are those of the contract', () => {
  expect(GATEWAY_LIMITS).toEqual({
    nameChars: 64,
    listMs: 30_000,
    listRetryMs: 5_000,
    callMs: 120_000,
    instructionsMs: 3_000,
    instructionsChars: 8_000,
    viewMs: 3_000,
    viewKeepMs: 30_000,
    viewRetryMs: 5_000,
    viewSources: 64,
    viewHiddenTools: 512,
    answerBytes: 4_194_304,
    keptBytes: 33_554_432,
  });
});
