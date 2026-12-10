import { fail } from '@agentage/extension/internal';

export type GitSlots = {
  // A git process slot of the extension, or BUSY; with several extensions one never holds the last.
  take: (ext: string) => () => void;
  // The one writer of a git database (the folder of its repos), or BUSY: two pushes never race on the quota.
  lock: (home: string) => () => void;
};

const busy = (message: string) => fail('RATE_LIMITED', message, { code: 'BUSY' });

const once = (free: () => void) => {
  let done = false;
  return () => {
    if (!done) free();
    done = true;
  };
};

export const createGitSlots = (max: number, extensions: number): GitSlots => {
  const held = new Map<string, number>();
  const writing = new Set<string>();
  let all = 0;
  const own = extensions > 1 ? Math.max(1, max - 1) : max;
  const take = (ext: string) => {
    const mine = held.get(ext) ?? 0;
    if (all >= max || mine >= own) throw busy(`${max} git processes at once`);
    all += 1;
    held.set(ext, mine + 1);
    return once(() => ((all -= 1), held.set(ext, (held.get(ext) ?? 1) - 1)));
  };
  const lock = (home: string) => {
    if (writing.has(home)) throw busy('another push to this database runs');
    writing.add(home);
    return once(() => writing.delete(home));
  };
  return { take, lock };
};
