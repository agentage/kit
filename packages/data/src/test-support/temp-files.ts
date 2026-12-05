import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';

const ppidOf = (pid: string): number => {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
};

// The biggest deleted file (a SQLite temp file is unlinked at once) held by a child of this process.
const biggestDeleted = (): number => {
  let max = 0;
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      if (ppidOf(pid) !== process.pid) continue;
      for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        if (!readlinkSync(`/proc/${pid}/fd/${fd}`).endsWith('(deleted)')) continue;
        max = Math.max(max, statSync(`/proc/${pid}/fd/${fd}`).size);
      }
    } catch {
      // the process or the file is gone
    }
  }
  return max;
};

// Runs the call and returns its answer with the largest temp file the workers held meanwhile.
export const withTempWatch = async <T>(run: Promise<T>): Promise<[T, number]> => {
  let max = 0;
  const timer = setInterval(() => (max = Math.max(max, biggestDeleted())), 15);
  try {
    return [await run, max];
  } finally {
    clearInterval(timer);
  }
};
