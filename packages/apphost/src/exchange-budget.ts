const MINUTE_MS = 60_000;
const QUARTER_MS = 900_000;
const MAX_ADDRESSES = 5000;
// Above this share of the ceiling, addresses that auth refused lately get no more misses.
const SOFT = 0.8;

export type AddressLimit = (address: string) => boolean;

// allow(address): false over `max` exchanges at auth per address in a minute.
export const createAddressLimit = (max = 30, now = Date.now): AddressLimit => {
  const seen = new Map<string, { start: number; n: number }>();
  return (address) => {
    const hit = seen.get(address);
    if (hit && now() - hit.start < MINUTE_MS) return ++hit.n <= max;
    if (seen.size >= MAX_ADDRESSES) seen.clear();
    seen.set(address, { start: now(), n: 1 });
    return true;
  };
};

export const REFUSED_PER_MINUTE = 5;
export const DEFAULT_BUDGET = 3000;

export interface Budget {
  // Seconds an address must wait for a miss to reach auth; 0 when it may go.
  wait(address: string): number;
  // The router makes one exchange call at auth.
  asked(): void;
  // Auth refused an input of this address as signed out.
  refused(address: string): void;
}

interface Window {
  start: number;
  n: number;
}

const left = (win: Window, span: number, now: number) =>
  Math.max(Math.ceil((win.start + span - now) / 1000), 1);

export const createBudget = (ceiling = DEFAULT_BUDGET, now = Date.now): Budget => {
  const refusals = new Map<string, Window>();
  let calls: Window = { start: now(), n: 0 };
  const live = (win: Window | undefined, span: number) =>
    win && now() - win.start < span ? win : undefined;
  return {
    wait(address) {
      const refused = live(refusals.get(address), MINUTE_MS);
      const total = live(calls, QUARTER_MS)?.n ?? 0;
      if (refused && refused.n >= REFUSED_PER_MINUTE) return left(refused, MINUTE_MS, now());
      if (total >= ceiling) return left(calls, QUARTER_MS, now());
      return refused && total >= ceiling * SOFT ? left(refused, MINUTE_MS, now()) : 0;
    },
    asked() {
      calls = live(calls, QUARTER_MS) ?? { start: now(), n: 0 };
      calls.n++;
    },
    refused(address) {
      const win = live(refusals.get(address), MINUTE_MS) ?? { start: now(), n: 0 };
      if (refusals.size >= MAX_ADDRESSES) refusals.clear();
      refusals.set(address, { ...win, n: win.n + 1 });
    },
  };
};
