import { type DbCall, type DbOutcome, processExecutor } from '@agentage/extension/internal';
import { createSlots, type PoolInput, type SlotOptions } from './pool-slots.js';

export { type PoolInput } from './pool-slots.js';
export type PoolOptions = SlotOptions;

export type SqlitePool = {
  call(input: PoolInput, call: DbCall): Promise<DbOutcome>;
  size(): number;
  close(): Promise<void>;
};

// One process for each open handle (about 74 MB each): a hard cap, busy ones included.
export const POOL_LIMITS = { maxProcs: 6, queue: 16, idleMs: 5 * 60_000, callMs: 30_000 };

const outcome = (code: 'TIMEOUT' | 'BUSY', message: string): DbOutcome => ({
  ok: false,
  code,
  message,
});

const timed = (run: Promise<DbOutcome>, ms: number, late: () => void): Promise<DbOutcome> => {
  let timer: NodeJS.Timeout | undefined;
  const stop = new Promise<DbOutcome>((done) => {
    const over = outcome('TIMEOUT', `no answer in ${ms} ms; the call was stopped`);
    timer = setTimeout(() => (late(), done(over)), ms);
  });
  return Promise.race([run, stop]).finally(() => clearTimeout(timer));
};

// A process that died (out of memory, killed) answers UNAVAILABLE: its slot is freed at once.
const dead = (out: DbOutcome) => !out.ok && (out.code === 'UNAVAILABLE' || out.code === 'TIMEOUT');

export const createSqlitePool = (options: Partial<PoolOptions> = {}): SqlitePool => {
  const o = { executor: processExecutor(), ...POOL_LIMITS, ...options };
  const slots = createSlots(o);
  const call = async (input: PoolInput, one: DbCall) => {
    const got = await slots.take(input);
    if (!got) return outcome('BUSY', 'every database process is in use; try again');
    const [key, held] = got;
    const out = await timed(held.executor.call(one), o.callMs, () => void slots.drop(key, held));
    if (dead(out)) void slots.drop(key, held);
    slots.release(key, held);
    return out;
  };
  return { call, size: slots.size, close: slots.close };
};
