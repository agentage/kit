import { describe, expect, it, vi } from 'vitest';
import { type PartResult } from '@agentage/extension/internal';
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

  it('keeps a failed read 5 s from its end, so the next list does not wait for it', async () => {
    let now = 0;
    const lists = createSourceLists(() => now);
    const failure = { ok: false, kind: 'timeout' } as const;
    const fails = vi.fn(async () => ((now += 30_000), failure));
    expect(await lists('c1', 'alpha', fails)).toEqual(failure);
    now = 34_999;
    expect(await lists('c1', 'alpha', fails)).toEqual(failure);
    expect(fails).toHaveBeenCalledTimes(1);
    const works = async () => okOf('alpha_a');
    expect(await lists('c2', 'alpha', works)).toMatchObject({ ok: true });
    now = 35_000;
    expect(await lists('c1', 'alpha', works)).toMatchObject({ ok: true });
  });

  it('counts a failure in the total size', async () => {
    const lists = createSourceLists(() => 0, 100);
    const error = { code: -32000, message: 'x'.repeat(200) };
    const fails = vi.fn(async () => ({ ok: false, kind: 'rpc_error', error }) as const);
    for (let i = 0; i < 2; i++) await lists('c1', 'alpha', fails);
    expect(fails).toHaveBeenCalledTimes(2);
  });

  it('drops the oldest lists over the total size, never one that is still read', async () => {
    const lists = createSourceLists(() => 0, 250);
    const big = () => vi.fn(async () => okOf(`alpha_${'x'.repeat(50)}`));
    const [first, second, third] = [big(), big(), big()];
    let finish = (_answer: PartResult<unknown[]>) => {};
    const slow = vi.fn(() => new Promise<PartResult<unknown[]>>((resolve) => (finish = resolve)));
    const waiting = lists('slow', 'alpha', slow);
    await lists('c1', 'alpha', first);
    await lists('c2', 'alpha', second);
    await lists('c3', 'alpha', third);
    void lists('slow', 'alpha', slow);
    await lists('c3', 'alpha', third);
    await lists('c2', 'alpha', second);
    expect([slow, second, third].map((read) => read.mock.calls.length)).toEqual([1, 1, 1]);
    await lists('c1', 'alpha', first);
    expect(first).toHaveBeenCalledTimes(2);
    finish(okOf('alpha_a'));
    expect(await waiting).toMatchObject({ ok: true });
  });

  it('answers a list over the whole size and does not keep it', async () => {
    const lists = createSourceLists(() => 0, 20);
    const read = vi.fn(async () => okOf('alpha_a'));
    for (let i = 0; i < 2; i++)
      expect(await lists('c1', 'alpha', read)).toMatchObject({ ok: true });
    expect(read).toHaveBeenCalledTimes(2);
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
