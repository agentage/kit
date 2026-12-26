import { type PartResult } from '@agentage/extension/internal';
import { type CheckedTools, checkTools } from './check-tools.js';
import { createKeptMap, type KeptEntry } from './kept-map.js';
import { GATEWAY_LIMITS } from './limits.js';

interface Kept<T> extends KeptEntry {
  until: number;
  answer: Promise<PartResult<T>>;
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

// The answer of one source for one caller, kept listMs; a failed one is kept failedMs from its end.
export const createKeptAnswers = <T>(
  now = Date.now,
  maxBytes?: number,
  failedMs = 0
): KeptAnswers<T> => {
  const kept = createKeptMap<Kept<T>>(maxBytes);
  return (caller, id, read) => {
    const key = `${caller}:${id}`;
    const hit = kept.get(key);
    if (hit && hit.until > now()) return hit.answer;
    const ask = async (): Promise<PartResult<T>> => {
      const answer = await read();
      if (kept.get(key) !== entry) return answer;
      if (!answer.ok) entry.until = now() + failedMs;
      // A failure too: it can hold a long error text of the part.
      kept.weigh(entry, answer.ok ? answer.value : answer);
      return answer;
    };
    const entry: Kept<T> = { until: now() + GATEWAY_LIMITS.listMs, answer: ask(), bytes: 0 };
    kept.add(key, entry, ({ until }) => until <= now());
    return entry.answer;
  };
};

export const createSourceLists = (now = Date.now, maxBytes?: number): SourceLists => {
  const kept = createKeptAnswers<CheckedTools>(now, maxBytes, GATEWAY_LIMITS.listRetryMs);
  return (caller, id, read) =>
    kept(caller, id, async () => {
      const answer = await read();
      return answer.ok ? { ok: true, value: checkTools(id, answer.value) } : answer;
    });
};
