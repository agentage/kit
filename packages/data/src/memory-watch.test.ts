import { describe, expect, it, vi } from 'vitest';
import { type DbOutcome } from '@agentage/extension/internal';
import { OVER, watched } from './memory-watch.js';

const OK: DbOutcome = { ok: true, value: 1 };
const later = (out: DbOutcome, ms: number) => new Promise<DbOutcome>((r) => setTimeout(r, ms, out));
const MB = 2 ** 20;

describe('watched', () => {
  it('lets a call under the limit finish and kills nothing', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5, sample: async () => 50 * MB };
    expect(await watched(1, later(OK, 30), kill, watch)).toEqual(OK);
    expect(kill).not.toHaveBeenCalled();
  });

  it('kills the worker and answers TOO_LARGE when a sample passes the limit mid call', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5, sample: async () => 101 * MB };
    expect(await watched(1, later(OK, 2000), kill, watch)).toEqual(OVER);
    expect(kill).toHaveBeenCalled();
  });

  it('drops the worker when only the sample after the call is over the limit', async () => {
    const kill = vi.fn();
    const sizes = [10 * MB, 500 * MB];
    const watch = { limit: 100 * MB, everyMs: 1000, sample: async () => sizes.shift() ?? 0 };
    sizes.shift();
    expect(await watched(1, Promise.resolve(OK), kill, watch)).toEqual(OK);
    expect(kill).toHaveBeenCalledTimes(1);
  });
});
