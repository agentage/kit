import { z } from 'zod';
import { kitFetch } from '../agcid/fetch.js';
import { type HealthCheck } from '../health/health.js';
import { messageOf, type Log } from '../log/log.js';
import { retryOnce } from './token-check.js';

export const REVOKED_POLL_MS = 30_000;
const STALE_MS = 5 * 60_000;

const RevokedSchema = z.object({
  revoked: z.array(z.object({ jti: z.string(), exp: z.number() })),
  generatedAt: z.string(),
});

const readList = async (url: string, fetcher?: typeof fetch) => {
  const res = await kitFetch(url, { signal: AbortSignal.timeout(5000) }, fetcher);
  if (!res.ok) throw new Error(`the issuer answered ${res.status}`);
  return new Set(RevokedSchema.parse(await res.json()).revoked.map((entry) => entry.jti));
};

// Read every 30 s so a revoke holds within 60 s; a list over 5 min old refuses write and admin.
export const createRevokedList = (
  issuer: string,
  log: Log,
  now = Date.now,
  fetcher?: typeof fetch
) => {
  let ids = new Set<string>();
  let readAt: number | undefined;
  const refresh = async () => {
    try {
      ids = await retryOnce(() => readList(`${issuer}/.well-known/agentage-revoked`, fetcher));
      readAt = now();
    } catch (err) {
      log.warn('revoked list not read', { reason: messageOf(err) });
    }
  };
  const loaded = () => readAt !== undefined;
  const fresh = () => readAt !== undefined && now() - readAt <= STALE_MS;
  const check: HealthCheck = async () => (fresh() ? 'ok' : 'degraded');
  return { has: (jti: string) => ids.has(jti), loaded, fresh, refresh, check };
};
