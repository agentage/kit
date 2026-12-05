import { readFile } from 'node:fs/promises';
import { type DbOutcome } from '@agentage/extension/internal';

// V8 heap flags do not bound SQLite's own memory: the parent reads the resident size of a worker.
export const rssOf = async (pid: number): Promise<number> => {
  const status = await readFile(`/proc/${pid}/status`, 'utf8');
  const kb = /^VmRSS:\s+(\d+) kB/m.exec(status)?.[1];
  if (kb === undefined) throw new Error(`no VmRSS for process ${pid}`);
  return Number(kb) * 1024;
};

export type Watch = { limit: number; everyMs: number; sample?: (pid: number) => Promise<number> };

export const OVER: DbOutcome = {
  ok: false,
  code: 'TOO_LARGE',
  message: 'the database process used too much memory; the call was stopped',
};

// A worker that cannot be read is not trusted: the call fails and the worker is killed.
export const BLIND: DbOutcome = {
  ok: false,
  code: 'UNAVAILABLE',
  message: 'the database process could not be watched; the call was stopped',
};

// Samples the worker during the call; over the limit it is killed (a spike seen after the call too).
export const watched = (
  pid: number | undefined,
  run: Promise<DbOutcome>,
  kill: () => void,
  { limit, everyMs, sample = rssOf }: Watch
): Promise<DbOutcome> => {
  if (pid === undefined) return (kill(), Promise.resolve(BLIND));
  let timer: NodeJS.Timeout | undefined;
  let reading = false;
  const stop = (done: (out: DbOutcome) => void) => (bytes: number | undefined) =>
    bytes === undefined ? (kill(), done(BLIND)) : bytes > limit && (kill(), done(OVER));
  const over = new Promise<DbOutcome>((done) => {
    timer = setInterval(() => {
      if (reading) return;
      reading = true;
      void sample(pid)
        .then(stop(done), () => stop(done)(undefined))
        .finally(() => (reading = false));
    }, everyMs);
  });
  const last = async (out: DbOutcome) => {
    const bytes = await sample(pid).catch(() => undefined);
    if (bytes === undefined) return (kill(), BLIND);
    return (bytes > limit && kill(), out);
  };
  return Promise.race([run.then(last), over]).finally(() => clearInterval(timer));
};
