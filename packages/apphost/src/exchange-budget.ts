const MINUTE_MS = 60_000;
const QUARTER_MS = 900_000;
const MAX_ADDRESSES = 5000;
const TRUST_MS = 86_400_000;
const MAX_TRUSTED = 20_000;
const TRICKLE_MS = 10_000;
// Above this share of the ceiling, addresses that auth refused lately get no more misses.
const SOFT = 0.8;

// The newest entry goes last; at the cap the oldest goes, so a flood never wipes its own count.
const put = <V>(map: Map<string, V>, key: string, value: V, max: number) => {
  map.delete(key);
  const [oldest] = map.keys();
  if (map.size >= max && oldest !== undefined) map.delete(oldest);
  map.set(key, value);
};

export type AddressLimit = (address: string) => boolean;

// allow(address): false over `max` exchanges at auth per address in a minute.
export const createAddressLimit = (max = 30, now = Date.now): AddressLimit => {
  const seen = new Map<string, { start: number; n: number }>();
  return (address) => {
    const hit = seen.get(address);
    if (hit && now() - hit.start < MINUTE_MS) return ++hit.n <= max;
    put(seen, address, { start: now(), n: 1 }, MAX_ADDRESSES);
    return true;
  };
};

export const REFUSED_PER_MINUTE = 5;
export const DEFAULT_BUDGET = 3000;

// How one call at auth ended: auth knew the credential, signed it out, or did not answer.
export type Settle = (outcome: 'accepted' | 'refused' | 'failed') => void;

export interface Budget {
  // Seconds a call with this credential hash must wait to reach auth; 0 when it may go.
  wait(address: string, hash: string): number;
  // The router makes one exchange call at auth; an unknown credential counts as in flight.
  asked(address: string, hash: string): Settle;
}

interface Window {
  start: number;
  n: number;
}

const left = (win: Window, span: number, now: number) =>
  Math.max(Math.ceil((win.start + span - now) / 1000), 1);

export const createBudget = (ceiling = DEFAULT_BUDGET, now = Date.now): Budget => {
  const refusals = new Map<string, Window>();
  const pending = new Map<string, number>();
  const trusted = new Map<string, number>();
  const trickle = new Map<string, { hash: string; at: number }>();
  let calls: Window = { start: now(), n: 0 };
  const live = (win: Window | undefined, span: number) =>
    win && now() - win.start < span ? win : undefined;
  const known = (hash: string) => (trusted.get(hash) ?? 0) > now();
  const strikes = (address: string) =>
    (live(refusals.get(address), MINUTE_MS)?.n ?? 0) + (pending.get(address) ?? 0);
  // An unknown credential of a limited address: one per 10 s may go, the same one again at once.
  const slot = (address: string, hash: string) => {
    const last = trickle.get(address);
    const fresh = last !== undefined && now() - last.at < TRICKLE_MS;
    if (fresh && last.hash === hash) return 0;
    if (fresh) return Math.max(Math.ceil((last.at + TRICKLE_MS - now()) / 1000), 1);
    put(trickle, address, { hash, at: now() }, MAX_ADDRESSES);
    return 0;
  };
  const release = (address: string) => {
    const n = (pending.get(address) ?? 1) - 1;
    if (n > 0) pending.set(address, n);
    else pending.delete(address);
  };
  const refuse = (address: string) => {
    const win = live(refusals.get(address), MINUTE_MS) ?? { start: now(), n: 0 };
    put(refusals, address, { ...win, n: win.n + 1 }, MAX_ADDRESSES);
  };
  return {
    wait(address, hash) {
      const total = live(calls, QUARTER_MS)?.n ?? 0;
      if (total >= ceiling) return left(calls, QUARTER_MS, now());
      const strike = strikes(address);
      const limited = strike >= REFUSED_PER_MINUTE || (strike > 0 && total >= ceiling * SOFT);
      return limited && !known(hash) ? slot(address, hash) : 0;
    },
    asked(address, hash) {
      calls = live(calls, QUARTER_MS) ?? { start: now(), n: 0 };
      calls.n++;
      const counted = !known(hash);
      if (counted) pending.set(address, (pending.get(address) ?? 0) + 1);
      return (outcome) => {
        if (counted) release(address);
        if (outcome === 'accepted') put(trusted, hash, now() + TRUST_MS, MAX_TRUSTED);
        if (outcome === 'refused') refuse(address);
      };
    },
  };
};
