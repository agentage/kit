import { GATEWAY_LIMITS } from './limits.js';

const MAX_KEPT = 1000;

export interface KeptEntry {
  // 0 while its value is read.
  bytes: number;
}

// What one cache keeps, oldest first: at most 1000 entries, and maxBytes of values as JSON.
export const createKeptMap = <E extends KeptEntry>(maxBytes: number = GATEWAY_LIMITS.keptBytes) => {
  const kept = new Map<string, E>();
  let total = 0;
  const drop = (key: string) => {
    total -= kept.get(key)?.bytes ?? 0;
    kept.delete(key);
  };
  return {
    get: (key: string) => kept.get(key),
    drop,
    // ended: an old entry that has no more use, dropped also when there is room.
    add: (key: string, entry: E, ended: (old: E) => boolean = () => false) => {
      drop(key);
      for (const [oldest, old] of kept) {
        if (!ended(old) && kept.size < MAX_KEPT) break;
        drop(oldest);
      }
      kept.set(key, entry);
    },
    // Of an entry that is still kept: its value is there now. json: a form that JSON holds whole.
    weigh: (entry: E, json: unknown) => {
      entry.bytes = Buffer.byteLength(JSON.stringify(json) ?? '');
      total += entry.bytes;
      for (const [key, { bytes }] of kept) {
        if (total <= maxBytes) return;
        if (bytes > 0) drop(key);
      }
    },
  };
};
