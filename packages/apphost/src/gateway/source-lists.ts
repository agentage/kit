import { type CheckedTools, checkTools } from './check-tools.js';
import { GATEWAY_LIMITS } from './limits.js';
import { type PartResult } from './part-client.js';

const MAX_KEPT = 1000;

interface Kept<T> {
  until: number;
  answer: Promise<PartResult<T>>;
  // 0 while it is read.
  bytes: number;
}

// caller: the hash of a credential. read: asks the part with the token of that caller.
export type KeptAnswers<T> = (
  caller: string,
  id: string,
  read: () => Promise<PartResult<T>>
) => Promise<PartResult<T>>;

export type SourceLists = (
  caller: string,
  id: string,
  read: () => Promise<PartResult<unknown[]>>
) => Promise<PartResult<CheckedTools>>;

// The answer of one source for one caller, kept listMs; a failed read is not kept.
export const createKeptAnswers = <T>(
  now = Date.now,
  maxBytes: number = GATEWAY_LIMITS.keptBytes
): KeptAnswers<T> => {
  const kept = new Map<string, Kept<T>>();
  let total = 0;
  const drop = (key: string) => {
    total -= kept.get(key)?.bytes ?? 0;
    kept.delete(key);
  };
  // The oldest entry is first, as each one lives equally long.
  const makeRoom = () => {
    for (const [key, { until }] of kept) {
      if (until > now() && kept.size < MAX_KEPT) return;
      drop(key);
    }
  };
  const weigh = (entry: Kept<T>, value: T) => {
    entry.bytes = Buffer.byteLength(JSON.stringify(value) ?? '');
    total += entry.bytes;
    for (const [key, { bytes }] of kept) {
      if (total <= maxBytes) return;
      if (bytes > 0) drop(key);
    }
  };
  return (caller, id, read) => {
    const key = `${caller}:${id}`;
    const hit = kept.get(key);
    if (hit && hit.until > now()) return hit.answer;
    const ask = async (): Promise<PartResult<T>> => {
      const answer = await read();
      if (kept.get(key) !== entry) return answer;
      if (answer.ok) weigh(entry, answer.value);
      else drop(key);
      return answer;
    };
    drop(key);
    makeRoom();
    const entry: Kept<T> = { until: now() + GATEWAY_LIMITS.listMs, answer: ask(), bytes: 0 };
    kept.set(key, entry);
    return entry.answer;
  };
};

export const createSourceLists = (now = Date.now, maxBytes?: number): SourceLists => {
  const kept = createKeptAnswers<CheckedTools>(now, maxBytes);
  return (caller, id, read) =>
    kept(caller, id, async () => {
      const answer = await read();
      return answer.ok ? { ok: true, value: checkTools(id, answer.value) } : answer;
    });
};
