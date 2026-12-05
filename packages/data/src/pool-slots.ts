import {
  type Executor,
  type ExecutorOf,
  type OpenDatabaseInput,
} from '@agentage/extension/internal';

export type PoolInput = OpenDatabaseInput & { file: string };
export type SlotOptions = {
  executor: ExecutorOf;
  maxProcs: number;
  queue: number;
  idleMs: number;
  callMs: number;
};
export type Open = { ext: string; executor: Executor; busy: number; idle?: NodeJS.Timeout };
type Got = [string, Open] | undefined;
type Wait = { key: string; ext: string; input: PoolInput; go: (got: Got) => void };
type Slots = {
  o: SlotOptions;
  open: Map<string, Open>;
  waiting: (Wait & { timer?: NodeJS.Timeout })[];
  closing: number;
};

const keyOf = (input: PoolInput) => `${input.mode}\u0000${input.file}`;
const count = (s: Slots) => s.open.size + s.closing;
const half = (s: Slots) => Math.max(1, Math.floor(s.o.maxProcs / 2));
const held = (s: Slots, ext: string) => [...s.open.values()].filter((h) => h.ext === ext).length;

// Share rule: at half of the processes, an extension gives way to a waiting one below half.
const fair = (s: Slots, ext: string) =>
  held(s, ext) < half(s) || !s.waiting.some((w) => w.ext !== ext && held(s, w.ext) < half(s));

// A process counts until it has exited; a handle given is dropped only if it is still the one open.
const drop = async (s: Slots, key: string, only?: Open): Promise<void> => {
  const one = s.open.get(key);
  if (!one || (only && one !== only)) return;
  s.open.delete(key);
  clearTimeout(one.idle);
  s.closing++;
  await one.executor.close().finally(() => (s.closing--, pump(s)));
};

const place = (s: Slots, w: Slots['waiting'][number]) => {
  const one = s.open.get(w.key) ?? { ext: w.ext, executor: s.o.executor(w.input), busy: 0 };
  s.open.delete(w.key);
  s.open.set(w.key, one);
  clearTimeout(one.idle);
  one.busy++;
  s.waiting.splice(s.waiting.indexOf(w), 1);
  clearTimeout(w.timer);
  w.go([w.key, one]);
};

// In queue order; an idle handle closes (LRU first, the map keeps use order) for each call short of room.
const pump = (s: Slots): void => {
  let short = 0;
  for (const w of s.waiting) {
    if (!fair(s, w.ext)) continue;
    if (s.open.has(w.key) || count(s) < s.o.maxProcs) return (place(s, w), pump(s));
    if (s.closing >= ++short) continue;
    const spare = [...s.open].find(([, one]) => one.busy === 0);
    if (spare) void drop(s, spare[0]);
  }
};

// A call waits at most callMs and at most `queue` calls of one extension wait; then none.
const take = (s: Slots, input: PoolInput): Promise<Got> =>
  new Promise((go) => {
    const w: Slots['waiting'][number] = { key: keyOf(input), ext: input.ownerId, input, go };
    if (s.waiting.filter((one) => one.ext === w.ext).length >= s.o.queue) return go(undefined);
    w.timer = setTimeout(() => {
      s.waiting.splice(s.waiting.indexOf(w), 1);
      go(undefined);
      pump(s);
    }, s.o.callMs).unref();
    s.waiting.push(w);
    pump(s);
  });

const release = (s: Slots, key: string, one: Open) => {
  one.busy--;
  if (s.open.get(key) === one && one.busy === 0)
    one.idle = setTimeout(() => void drop(s, key, one), s.o.idleMs).unref();
  pump(s);
};

const close = async (s: Slots) => {
  for (const w of s.waiting.splice(0)) (clearTimeout(w.timer), w.go(undefined));
  await Promise.all([...s.open.keys()].map((key) => drop(s, key)));
};

export const createSlots = (o: SlotOptions) => {
  const s: Slots = { o, open: new Map(), waiting: [], closing: 0 };
  return {
    take: (input: PoolInput) => take(s, input),
    release: (key: string, one: Open) => release(s, key, one),
    drop: (key: string, one: Open) => drop(s, key, one),
    close: () => close(s),
    size: () => count(s),
  };
};
