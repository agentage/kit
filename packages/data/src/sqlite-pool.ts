import {
  type DbCall,
  type DbOutcome,
  type Executor,
  type ExecutorOf,
  type OpenDatabaseInput,
  processExecutor,
} from '@agentage/extension/internal';

export type PoolOptions = { executor: ExecutorOf; maxOpen: number; idleMs: number; callMs: number };
export type PoolInput = OpenDatabaseInput & { file: string };

export type SqlitePool = {
  call(input: PoolInput, call: DbCall): Promise<DbOutcome>;
  size(): number;
  close(): Promise<void>;
};

// One process for each open handle (the broker's executor); a cap, an idle close and 30 s a call.
export const POOL_LIMITS = { maxOpen: 64, idleMs: 5 * 60_000, callMs: 30_000 };

type Open = { executor: Executor; busy: number; idle?: NodeJS.Timeout };

const timedOut = (ms: number): DbOutcome => ({
  ok: false,
  code: 'TIMEOUT',
  message: `no answer in ${ms} ms; the call was stopped`,
});

const timed = (run: Promise<DbOutcome>, ms: number, late: () => void): Promise<DbOutcome> => {
  let timer: NodeJS.Timeout | undefined;
  const stop = new Promise<DbOutcome>((done) => {
    timer = setTimeout(() => (late(), done(timedOut(ms))), ms);
  });
  return Promise.race([run, stop]).finally(() => clearTimeout(timer));
};

// The map keeps use order: the first entry with no call open is the least recently used.
const handles = (o: PoolOptions) => {
  const open = new Map<string, Open>();
  const drop = async (key: string) => {
    const one = open.get(key);
    open.delete(key);
    clearTimeout(one?.idle);
    await one?.executor.close();
  };
  const evict = () => {
    const spare = [...open].find(([, one]) => one.busy === 0);
    if (open.size > o.maxOpen && spare) void drop(spare[0]);
  };
  // A file has one handle for each mode, so one writer; the key is set before any await.
  const take = (input: PoolInput): [string, Open] => {
    const key = `${input.mode}\u0000${input.file}`;
    const one = open.get(key) ?? { executor: o.executor(input), busy: 0 };
    open.delete(key);
    open.set(key, one);
    clearTimeout(one.idle);
    one.busy++;
    evict();
    return [key, one];
  };
  return { open, drop, take };
};

export const createSqlitePool = (options: Partial<PoolOptions> = {}): SqlitePool => {
  const o = { executor: processExecutor(), ...POOL_LIMITS, ...options };
  const { open, drop, take } = handles(o);
  const call = async (input: PoolInput, one: DbCall) => {
    const [key, held] = take(input);
    const outcome = await timed(held.executor.call(one), o.callMs, () => void drop(key));
    held.busy--;
    if (open.get(key) === held && held.busy === 0)
      held.idle = setTimeout(() => void drop(key), o.idleMs).unref();
    return outcome;
  };
  const close = async () => void (await Promise.all([...open.keys()].map(drop)));
  return { call, size: () => open.size, close };
};
