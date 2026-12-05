import { readFile } from 'node:fs/promises';
import { type DbOutcome } from '@agentage/extension/internal';

// V8 heap flags do not bound SQLite's own memory: the parent reads the resident size of a worker.
export const rssOf = async (pid: number): Promise<number> => {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
  return Number(/^VmRSS:\s+(\d+) kB/m.exec(status)?.[1] ?? 0) * 1024;
};

export type Watch = { limit: number; everyMs: number; sample?: (pid: number) => Promise<number> };

export const OVER: DbOutcome = {
  ok: false,
  code: 'TOO_LARGE',
  message: 'the database process used too much memory; the call was stopped',
};

// Samples the worker during the call; over the limit it is killed (a spike seen after the call too).
export const watched = (
  pid: number | undefined,
  run: Promise<DbOutcome>,
  kill: () => void,
  { limit, everyMs, sample = rssOf }: Watch
): Promise<DbOutcome> => {
  if (pid === undefined) return run;
  let timer: NodeJS.Timeout | undefined;
  let reading = false;
  const over = new Promise<DbOutcome>((done) => {
    timer = setInterval(() => {
      if (reading) return;
      reading = true;
      void sample(pid)
        .then((bytes) => bytes > limit && (kill(), done(OVER)))
        .finally(() => (reading = false));
    }, everyMs);
  });
  const last = async (out: DbOutcome) => ((await sample(pid)) > limit && kill(), out);
  return Promise.race([run.then(last), over]).finally(() => clearInterval(timer));
};
