import { describe, expect, it } from 'vitest';
import { safeHosts } from './safe-hosts.js';

describe('safeHosts', () => {
  it('keeps a list of host names', () => {
    expect(safeHosts(['one', 'two-2'])).toEqual(['one', 'two-2']);
  });

  it.each([
    [undefined],
    [null],
    ['one'],
    [{ 0: 'one', length: 2 }],
    [[]],
    [['one']],
    [['one', 'one']],
    [['one', 7]],
    [['one', 'Two']],
    [['one', 'two.test']],
    [['one', 'evil.test/']],
    [['one', 'a@b']],
    [['one', 'two\n']],
    [['one', '']],
    [['one', 'x'.repeat(64)]],
  ])('drops %j', (value) => expect(safeHosts(value)).toBeUndefined());
});
