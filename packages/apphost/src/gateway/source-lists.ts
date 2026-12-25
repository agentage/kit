import { GATEWAY_LIMITS } from './limits.js';
import { type MergedTools, mergeTools } from './merge-tools.js';
import { type PartResult } from './part-client.js';

const MAX_KEPT = 1000;

interface Kept {
  until: number;
  tools: Promise<PartResult<MergedTools>>;
}

// caller: the hash of a credential. read: asks the part with the token of that caller.
export type SourceLists = (
  caller: string,
  id: string,
  read: () => Promise<PartResult<unknown[]>>
) => Promise<PartResult<MergedTools>>;

// The list of one source for one caller, kept listMs; a failed read is not kept.
export const createSourceLists = (now = Date.now): SourceLists => {
  const kept = new Map<string, Kept>();
  // The oldest entry is first, as each one lives equally long.
  const makeRoom = () => {
    for (const [key, { until }] of kept) {
      if (until > now() && kept.size < MAX_KEPT) return;
      kept.delete(key);
    }
  };
  return (caller, id, read) => {
    const key = `${caller}:${id}`;
    const hit = kept.get(key);
    if (hit && hit.until > now()) return hit.tools;
    const ask = async (): Promise<PartResult<MergedTools>> => {
      const answer = await read();
      if (answer.ok) return { ok: true, value: mergeTools([{ id, tools: answer.value }]) };
      if (kept.get(key) === entry) kept.delete(key);
      return answer;
    };
    kept.delete(key);
    makeRoom();
    const entry: Kept = { until: now() + GATEWAY_LIMITS.listMs, tools: ask() };
    kept.set(key, entry);
    return entry.tools;
  };
};
