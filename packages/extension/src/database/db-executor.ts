import { fileURLToPath } from 'node:url';
import { type ChildProcess, fork } from 'node:child_process';
import { type DbOutcome } from './broker-protocol.js';
import { openDatabase, type OpenDatabaseInput } from './open-database.js';
import { type DatabaseHandle } from './sqlite-database.js';
import { type DbCall, runCall, settled } from './db-run.js';

// One open database of one child: its calls in order, and a close that may cut a call short.
export interface Executor {
  call(call: DbCall): Promise<DbOutcome>;
  close(): Promise<void>;
  // The OS process of the handle, when it has one: the data service reads its memory.
  pid?: number;
}

export type ExecutorOf = (input: OpenDatabaseInput) => Executor;

// The built entry beside this file; the tests of src point at the dist one.
export const DB_WORKER = fileURLToPath(new URL('./db-worker.js', import.meta.url));

const closed: DbOutcome = {
  ok: false,
  code: 'UNAVAILABLE',
  message: 'the database handle closed before it answered',
};

type Waiting = Map<number, (outcome: DbOutcome) => void>;

export const DB_OPEN_ENV = 'AGENTAGE_DB_OPEN';

// Every answer by its id; a process that ends answers what still waits as closed.
const answers = (child: ChildProcess, waiting: Waiting) => {
  const failAll = () => {
    for (const done of waiting.values()) done(closed);
    waiting.clear();
  };
  child.on('message', ({ id, outcome }: { id: number; outcome: DbOutcome }) => {
    waiting.get(id)?.(outcome);
    waiting.delete(id);
  });
  child.on('error', failAll).on('exit', failAll);
};

const killed = (child: ChildProcess) => async () => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exit;
};

// sh sets the kernel data limit (RLIMIT_DATA), then becomes node: with no limit set, no process starts.
const CAPPED = 'ulimit -d "$1" && shift && exec "$@"';

// How node starts: with a data limit in MiB, through sh in the same process (same pid).
const startOf = (flags: string[], dataMb?: number) => {
  const execArgv = ['--disable-warning=ExperimentalWarning', ...flags];
  if (dataMb === undefined) return { execArgv };
  const limit = String(dataMb * 1024);
  return {
    execPath: '/bin/sh',
    execArgv: ['-c', CAPPED, 'sh', limit, process.execPath, ...execArgv],
  };
};

// A process per handle: SIGKILL stops even a query that never yields, which a worker thread cannot.
// More flags (the data service caps the heap of each process) go before the entry; dataMb caps its memory.
export const processExecutor =
  (file = DB_WORKER, flags: string[] = [], dataMb?: number): ExecutorOf =>
  (input) => {
    const env = { ...process.env, [DB_OPEN_ENV]: JSON.stringify(input) };
    const stdio = ['ignore', 'ignore', 'inherit', 'ipc'] as const;
    const start = { env, stdio: [...stdio], serialization: 'advanced' as const };
    const child = fork(file, [], { ...start, ...startOf(flags, dataMb) });
    const waiting: Waiting = new Map();
    answers(child, waiting);
    let next = 0;
    const call = (one: DbCall) =>
      new Promise<DbOutcome>((resolve) => {
        const id = ++next;
        waiting.set(id, resolve);
        child.send({ id, call: one }, (err) => err && waiting.get(id)?.(closed));
      });
    return { call, close: killed(child), ...(child.pid !== undefined && { pid: child.pid }) };
  };

// The same calls in this process: the entry of the database process, and tests.
export const inlineExecutor: ExecutorOf = (input) => {
  const start = (): Promise<DatabaseHandle> => {
    const one = openDatabase(input);
    one.catch(() => undefined);
    return one;
  };
  let opening: Promise<DatabaseHandle> | undefined = start();
  // A failed open (a migration that failed) is tried again by the next call.
  const handle = async () => {
    const mine = (opening ??= start());
    return mine.catch((err: unknown) => {
      if (opening === mine) opening = undefined;
      throw err;
    });
  };
  return {
    call: (one) => settled(async () => runCall(await handle(), one)),
    close: async () => (await opening?.catch(() => undefined))?.close(),
  };
};
