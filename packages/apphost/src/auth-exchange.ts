import { createHash } from 'node:crypto';
import { fail } from '@agentage/extension/internal';
import {
  type Access,
  askAuth,
  type AskOptions,
  type ExchangeAnswer,
  type Outcome,
} from './auth-answer.js';
import { type AddressLimit, type Budget, type Settle } from './exchange-budget.js';
import { type Credential, tokenValue } from './cloud-credentials.js';
import { claimsOf } from './cloud-ingest.js';

const EARLY_MS = 30_000;
const SIGNED_OUT_MS = 30_000;
// An admin refusal lasts about as long as a write token, so a non-admin probes admin once per token.
const REFUSED_MS = 240_000;
const EXCHANGE_MS = 5000;
const MAX_CACHED = 5000;

// The session token value alone: a rotated data cookie or an added cookie must hit the same entry.
const TOKEN = /^(?:__Secure-|__Host-)?better-auth[.-]session_token=(.*)$/;

const secretOf = (credential: Credential): string => {
  if (!('cookie' in credential)) return credential.authorization;
  const parts = credential.cookie.split(';').map((part) => TOKEN.exec(part.trim())?.[1]);
  // The value as auth reads it (unquoted, percent-decoded), so one token has one key.
  const tokens = new Set(parts.filter((token) => token !== undefined).map(tokenValue));
  // Two different tokens (a planted twin from a sibling host): the whole string.
  return tokens.size === 1 ? [...tokens][0]! : credential.cookie;
};

export const hashOf = (credential: Credential) =>
  createHash('sha256').update(secretOf(credential)).digest('hex');

export const keyOf = (credential: Credential, id: string) => `${hashOf(credential)}:${id}`;

// The end of a JWT credential, not verified: it only makes a kept token end earlier.
const endOf = (credential: Credential): number => {
  if ('cookie' in credential) return Infinity;
  const { exp } = claimsOf(credential.authorization.replace(/^Bearer /, ''));
  return typeof exp === 'number' ? exp * 1000 : Infinity;
};

const untilOf = (data: Outcome, now: number, early: number, end: number) => {
  // Never 0, which says in flight.
  if (data) return Math.max(Math.min(Date.parse(data.expiresAt) - early, end), 1);
  return now + (data === false ? REFUSED_MS : SIGNED_OUT_MS);
};

export interface ExchangeOptions {
  issuer: string;
  fetcher?: typeof fetch;
  now?: () => number;
  allow?: AddressLimit;
  // The own count of exchange calls and of refusals (exchange-budget.ts); none: no such limit.
  budget?: Budget;
  timeoutMs?: number;
  // Sent to auth on the exchange call only, for the larger allowance of this router.
  routerKey?: string;
  // A cached token is reused until this long before its end (default 30 s).
  earlyMs?: number;
  // Each new token from auth, with the input kind the caller named (a log line, never the value).
  minted?: (token: string, id: string, input: string) => void;
}

// Of one request that asks for more than one id: all its calls cost one hit of the address limit.
export interface Toll {
  paid?: boolean;
}

export interface Exchange {
  (
    credential: Credential,
    id: string,
    access: Access | Access[],
    address?: string
  ): Promise<ExchangeAnswer | null>;
  // The same, but a refusal says which: null signed out (401), false refused (403 or 400).
  // `missed` is called when a level is not in the store and auth is asked (Server-Timing).
  outcome(
    ...call: [...Parameters<Exchange>, input?: string, missed?: () => void, toll?: Toll]
  ): Promise<Outcome>;
  // Every id and access of one credential, also in flight: a signed-out cookie keeps no token.
  forget(credential: Credential): void;
}

interface Entry {
  data: Promise<Outcome>;
  until: number;
}

interface Cache {
  entries: Map<string, Entry>;
  now: () => number;
  early: number;
  minted: NonNullable<ExchangeOptions['minted']>;
  ask: AskOptions;
  budget?: Budget | undefined;
}

interface Gate {
  // Throws when this address may not cost a call at auth now; the answer settles the call.
  pay(hash: string): Settle;
}
type One = (credential: Credential, id: string, access: Access, gate: Gate) => Promise<Outcome>;

const cacheOf = (options: ExchangeOptions): Cache => ({
  entries: new Map(),
  now: options.now ?? Date.now,
  early: options.earlyMs ?? EARLY_MS,
  minted: options.minted ?? (() => undefined),
  ask: {
    issuer: options.issuer,
    fetcher: options.fetcher ?? fetch,
    timeoutMs: options.timeoutMs ?? EXCHANGE_MS,
    ...(options.routerKey && { routerKey: options.routerKey }),
  },
  budget: options.budget,
});

// A failed exchange leaves no entry: the next call asks auth again.
const settle = async (cache: Cache, key: string, entry: Entry, end: number): Promise<Outcome> => {
  const data = await entry.data.catch((err: unknown) => {
    cache.entries.delete(key);
    throw err;
  });
  entry.until = untilOf(data, cache.now(), cache.early, end);
  return data;
};

// Least recently used goes first; ended entries go before any live one.
const makeRoom = (cache: Cache) => {
  if (cache.entries.size < MAX_CACHED) return;
  const now = cache.now();
  for (const [key, e] of cache.entries) if (e.until && e.until <= now) cache.entries.delete(key);
  const [oldest] = cache.entries.keys();
  if (cache.entries.size >= MAX_CACHED && oldest !== undefined) cache.entries.delete(oldest);
};

// A hit moves to the end (LRU); an ended entry is dropped.
const hitOf = (cache: Cache, key: string): Entry | undefined => {
  const hit = cache.entries.get(key);
  if (hit) cache.entries.delete(key);
  if (!hit || (hit.until && hit.until <= cache.now())) return undefined;
  cache.entries.set(key, hit);
  return hit;
};

const oneOf =
  (cache: Cache, input = ''): One =>
  async (credential, id, access, gate) => {
    const key = `${keyOf(credential, id)}:${access}`;
    // In flight or still good: parallel calls of one page share one exchange.
    const hit = hitOf(cache, key);
    if (hit) return hit.data;
    // Only a miss costs a call to auth: random cookies from one address cannot use up auth's limit.
    const done = gate.pay(hashOf(credential));
    makeRoom(cache);
    const entry: Entry = { data: askAuth(cache.ask, credential, id, access), until: 0 };
    cache.entries.set(key, entry);
    const data = await settle(cache, key, entry, endOf(credential)).catch((err: unknown) => {
      done('failed');
      throw err;
    });
    if (data) cache.minted(data.token, id, input);
    done(data === null ? 'refused' : 'accepted');
    return data;
  };

// The level list is tried in order; the first answer wins and the list costs one address-limit hit.
const levelsOf =
  (one: One) =>
  async (credential: Credential, id: string, levels: Access[], gate: Gate): Promise<Outcome> => {
    for (const [i, level] of levels.entries()) {
      // A failed admin probe (429, 5xx) must not block a write token that is cached or obtainable.
      const data = await one(credential, id, level, gate).catch((err: unknown) => {
        if (i === levels.length - 1) throw err;
        return false as const;
      });
      if (data) return data;
      // Only an unavailable level (403 or 400) falls through; a signed-out 401 stops at once.
      if (data === null) return null;
    }
    return false;
  };

// exchange(credential, id, access): auth's token of one extension, cached until earlyMs before it ends.
export const createExchange = (options: ExchangeOptions): Exchange => {
  const allow = options.allow ?? (() => true);
  const cache = cacheOf(options);
  const outcome: Exchange['outcome'] = (...call) => {
    const [credential, id, access, address = '', input, missed, toll = {}] = call;
    const pay = (hash: string): Settle => {
      missed?.();
      if (!(toll.paid ??= allow(address))) throw fail('RATE_LIMITED', 'too many sign-in checks');
      const wait = cache.budget?.wait(address, hash);
      if (wait)
        throw Object.assign(fail('RATE_LIMITED', 'too many sign-in checks', { retryAfter: wait }), {
          limited: wait,
        });
      return cache.budget?.asked(address, hash) ?? (() => undefined);
    };
    return levelsOf(oneOf(cache, input))(credential, id, [access].flat(), { pay });
  };
  const exchange = async (...call: Parameters<Exchange>) => (await outcome(...call)) || null;
  const forget = (credential: Credential) => {
    const prefix = keyOf(credential, '');
    for (const key of cache.entries.keys()) if (key.startsWith(prefix)) cache.entries.delete(key);
  };
  return Object.assign(exchange, { forget, outcome });
};
