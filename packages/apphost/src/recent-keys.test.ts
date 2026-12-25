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

it('keeps a newer result when an older one of the same key fails late', async () => {
  let now = 0;
  const once = recentKeys<number>(() => now);
  const old = Promise.withResolvers<number>();
  const first = once('a', () => old.promise);
  now = KEY_MS;
  await once('a', async () => 2);
  old.reject(new Error('late'));
  await expect(first).rejects.toThrow('late');
  expect(await once('a', async () => 3)).toBe(2);
});
