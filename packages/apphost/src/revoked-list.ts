import { z } from 'zod';
import { type Log } from '@agentage/extension/internal';
import { type Exchange } from './auth-exchange.js';
import { type Credential } from './cloud-credentials.js';
import { jtiOf } from './cloud-swap.js';

const POLL_MS = 30_000;
const READ_MS = 5000;

const RevokedSchema = z.object({ revoked: z.array(z.object({ jti: z.string() })) });

export interface RevokedListOptions {
  issuer: string;
  log: Log;
  fetcher?: typeof fetch;
  everyMs?: number;
}

export interface RevokedList {
  has(jti: string): boolean;
  start(): void;
  stop(): void;
}

// auth's public list of revoked token ids. A failed read keeps the last list: the host serves on.
export const createRevokedList = (o: RevokedListOptions): RevokedList => {
  const { issuer, log, fetcher = fetch, everyMs = POLL_MS } = o;
  let ids = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const read = async () => {
    const signal = AbortSignal.timeout(READ_MS);
    const url = `${issuer}/.well-known/agentage-revoked`;
    const res = await fetcher(url, { signal, redirect: 'error' });
    if (!res.ok) throw new Error(`the issuer answered ${res.status}`);
    ids = new Set(RevokedSchema.parse(await res.json()).revoked.map(({ jti }) => jti));
  };
  const refresh = () =>
    read().catch((err: unknown) => {
      log.warn('revoked list not read', { reason: err instanceof Error ? err.message : 'unknown' });
    });
  const start = () => {
    if (timer) return;
    timer = setInterval(() => void refresh(), everyMs).unref();
    void refresh();
  };
  return { has: (jti) => ids.has(jti), start, stop: () => clearInterval(timer) };
};

// Before the store of tokens: a revoked credential gets no kept token. The unverified jti only refuses.
export const refusingRevoked = (
  exchange: Exchange,
  revoked: Pick<RevokedList, 'has'>
): Exchange => {
  const refused = (credential: Credential) => {
    if (!('authorization' in credential)) return false;
    const jti = jtiOf(credential.authorization.replace(/^Bearer /, ''));
    if (jti === undefined || !revoked.has(jti)) return false;
    exchange.forget(credential);
    return true;
  };
  const guarded = async (...call: Parameters<Exchange>) =>
    refused(call[0]) ? null : exchange(...call);
  const outcome: Exchange['outcome'] = async (...call) =>
    refused(call[0]) ? null : exchange.outcome(...call);
  return Object.assign(guarded, { outcome, forget: exchange.forget });
};
