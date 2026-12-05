import { closeSync, openSync, readSync } from 'node:fs';
import { type DbOutcome } from '@agentage/extension/internal';

// The resident size of a worker in bytes, 'gone' when it has ended, undefined when not read.
export type Status = { rss(): number | 'gone' | undefined; close(): void };

const page = Buffer.alloc(8192);

const rssIn = (text: string): number | 'gone' => {
  const kb = /^VmRSS:\s+(\d+) kB/m.exec(text)?.[1];
  // A process that ended but is not reaped yet has no VmRSS line.
  return kb === undefined ? 'gone' : Number(kb) * 1024;
};

// Opened once at spawn: a later read needs no new descriptor, so a full fd table cannot blind it.
export const openStatus = (pid: number): Status => {
  let fd: number | undefined = openSync(`/proc/${pid}/status`, 'r');
  const rss = () => {
    if (fd === undefined) return 'gone';
    try {
      return rssIn(page.toString('utf8', 0, readSync(fd, page, 0, page.length, 0)));
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ESRCH' ? 'gone' : undefined;
    }
  };
  const close = () => {
    if (fd !== undefined) closeSync(fd);
    fd = undefined;
  };
  return { rss, close };
};

// A platform with no /proc (a test flag only): nothing is read, nothing is killed.
export const UNWATCHED: Status = { rss: () => undefined, close: () => undefined };

export type Watch = { limit: number; everyMs: number };

export const OVER: DbOutcome = {
  ok: false,
  code: 'TOO_LARGE',
  message: 'the database process used too much memory; the call was stopped',
};

export const GONE: DbOutcome = {
  ok: false,
  code: 'UNAVAILABLE',
  message: 'the database process could not be watched; the call was stopped',
};

// Over the limit or ended: the worker is stopped. A sample that could not be read is skipped.
const verdictOf = (status: Status, limit: number): DbOutcome | undefined => {
  const bytes = status.rss();
  if (bytes === 'gone') return GONE;
  return bytes !== undefined && bytes > limit ? OVER : undefined;
};

// The second layer after the kernel cap: samples the worker during the call and once after it.
export const watched = (
  status: Status | undefined,
  run: Promise<DbOutcome>,
  kill: () => void,
  { limit, everyMs }: Watch
): Promise<DbOutcome> => {
  if (status === undefined) return (kill(), Promise.resolve(GONE));
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<DbOutcome>((done) => {
    timer = setInterval(() => {
      const out = verdictOf(status, limit);
      if (out) (kill(), done(out));
    }, everyMs);
  });
  const last = (out: DbOutcome) => (verdictOf(status, limit) && kill(), out);
  return Promise.race([run.then(last), over]).finally(() => clearInterval(timer));
};
