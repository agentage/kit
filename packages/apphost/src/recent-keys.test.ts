import { expect, it, vi } from 'vitest';
import { KEY_MS, recentKeys } from './recent-keys.js';

it('keeps a result for its time; a failed one frees the key at once', async () => {
  let now = 0;
  const once = recentKeys<number>(() => now);
  const make = vi.fn(async () => make.mock.calls.length);
  expect([await once('a', make), await once('a', make)]).toEqual([1, 1]);
  now = KEY_MS;
  expect(await once('a', make)).toBe(2);
  await expect(once('b', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(await once('b', make)).toBe(3);
});
