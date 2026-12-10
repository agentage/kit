import {
  type DbCall,
  type DbOutcome,
  type Executor,
  type ExecutorOf,
  processExecutor,
} from '@agentage/extension/internal';
import { openStatus, type Status, watched } from './memory-watch.js';
import { createSlots, type PoolInput, type SlotOptions } from './pool-slots.js';

export { type PoolInput } from './pool-slots.js';
export type PoolOptions = SlotOptions & {
  rssBytes: number;
  sampleMs: number;
  status?: (pid: number) => Status;
};

export type SqlitePool = {
  call(input: PoolInput, call: DbCall): Promise<DbOutcome>;
  // Closes the handles that match, so the next call opens again (and migrates).
  invalidate(match: (input: PoolInput) => boolean): Promise<void>;
  // How many open handles match, a busy one too.
  held(match: (input: PoolInput) => boolean): number;
  size(): number;
  close(): Promise<void>;
};

// One process for each open handle: a hard cap, busy ones included.
export const POOL_LIMITS = {
  maxProcs: 4,
  queue: 16,
  idleMs: 5 * 60_000,
  callMs: 30_000,
  // The kernel caps the data of a process at 208 MiB; its code pages (about 45 MB) come on top.
  rssBytes: 256 * 2 ** 20,
  sampleMs: 20,
};

type Statuses = WeakMap<Executor, Status>;

// The status file opens with the process; a worker whose file cannot open is not watched (killed).
const withStatus =
  (executor: ExecutorOf, open: (pid: number) => Status, statuses: Statuses): ExecutorOf =>
  (input) => {
    const one = executor(input);
    let status: Status | undefined;
    try {
      status = one.pid === undefined ? undefined : open(one.pid);
    } catch {
      status = undefined;
    }
    const close = () => one.close().finally(() => status?.close());
    const watchedOne = { ...one, close };
    if (status) statuses.set(watchedOne, status);
    return watchedOne;
  };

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
  const o = { executor: processExecutor(), status: openStatus, ...POOL_LIMITS, ...options };
  const statuses: Statuses = new WeakMap();
  const slots = createSlots({ ...o, executor: withStatus(o.executor, o.status, statuses) });
  const memory = { limit: o.rssBytes, everyMs: o.sampleMs };
  const call = async (input: PoolInput, one: DbCall) => {
    const got = await slots.take(input);
    if (!got) return outcome('BUSY', 'every database process is in use; try again');
    const [key, held] = got;
    const stop = () => void slots.drop(key, held);
    const status = statuses.get(held.executor);
    const run = watched(status, held.executor.call(one), stop, memory);
    const out = await timed(run, o.callMs, stop);
    if (dead(out)) void slots.drop(key, held);
    slots.release(key, held);
    return out;
  };
  return {
    call,
    invalidate: slots.invalidate,
    held: slots.held,
    size: slots.size,
    close: slots.close,
  };
};
