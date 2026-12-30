import { type Log } from '@agentage/extension/internal';

// How long a row serves a document of another build: a deploy rolls the router and the row at once.
export const GRACE_MS = 60_000;

export interface BuildGrace {
  accept(upstream: string, mismatch: string | null): boolean;
  // Forgets every upstream that is not in the rows now.
  keepOnly(upstreams: Set<string>): void;
}

// One clock per upstream, from its first mismatch; only a document that matches resets it.
export const createBuildGrace = (log: Log, now: () => number = Date.now): BuildGrace => {
  const since = new Map<string, number>();
  const begin = (upstream: string, reason: string) => {
    const at = now();
    since.set(upstream, at);
    log.warn('document of another build served for now', { upstream, reason, graceMs: GRACE_MS });
    return at;
  };
  const accept = (upstream: string, mismatch: string | null) => {
    if (mismatch !== null)
      return now() - (since.get(upstream) ?? begin(upstream, mismatch)) < GRACE_MS;
    since.delete(upstream);
    return true;
  };
  const keepOnly = (upstreams: Set<string>) => {
    for (const upstream of since.keys()) if (!upstreams.has(upstream)) since.delete(upstream);
  };
  return { accept, keepOnly };
};
