import { describe, expect, it, vi } from 'vitest';
import { type PartResult } from './part-client.js';
import { createSourceLists } from './source-lists.js';

const okOf = (name: string): PartResult<unknown[]> => ({ ok: true, value: [{ name }] });

describe('the kept list of one source for one caller', () => {
  it('lives 30 s and never serves another caller or another source', async () => {
    let now = 0;
    const lists = createSourceLists(() => now);
    const read = vi.fn(async () => okOf('alpha_a'));
    await Promise.all([lists('c1', 'alpha', read), lists('c1', 'alpha', read)]);
    now = 29_999;
    await lists('c1', 'alpha', read);
    expect(read).toHaveBeenCalledTimes(1);
    await lists('c2', 'alpha', read);
    await lists('c1', 'beta', read);
    expect(read).toHaveBeenCalledTimes(3);
    now = 30_000;
    await lists('c1', 'alpha', read);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('does not keep a failed read', async () => {
    const lists = createSourceLists();
    const failure = { ok: false, kind: 'timeout' } as const;
    expect(await lists('c1', 'alpha', async () => failure)).toEqual(failure);
    expect(await lists('c1', 'alpha', async () => okOf('alpha_a'))).toMatchObject({ ok: true });
  });

  it('drops the oldest list over 1000', async () => {
    const lists = createSourceLists(() => 0);
    const read = vi.fn(async () => okOf('alpha_a'));
    for (let i = 0; i <= 1000; i++) await lists(`c${i}`, 'alpha', read);
    await lists('c1000', 'alpha', read);
    expect(read).toHaveBeenCalledTimes(1001);
    await lists('c0', 'alpha', read);
    expect(read).toHaveBeenCalledTimes(1002);
  });
});
