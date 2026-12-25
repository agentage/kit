import { type CloudRequest } from './cloud-credentials.js';
import { claimsOf } from './cloud-ingest.js';

const BEARER = /^bearer\s+(aga_[\w-]+\.[\w-]+\.[\w-]+)$/i;
const VERBS = new Set(['read', 'write', 'admin']);

const namesOnly = (scope: unknown, id: string) =>
  typeof scope === 'string' && scope.startsWith(`${id}:`) && VERBS.has(scope.slice(id.length + 1));

// An actor token (via actor, act) is for the data service only: never passed at /api or /mcp.
const isActor = (claims: { via?: unknown; act?: unknown }) =>
  claims.via === 'actor' || claims.act !== undefined;

// Only for an id the installation key `accepts` grants. Unverified on purpose: an xt_ of exactly
// `<id>:<verb>` goes to the part of id, which verifies it; an unverified claim here only refuses.
export const exchangeTokenOf = (
  req: CloudRequest,
  id: string,
  accepts: ReadonlySet<string>
): string | undefined => {
  if (!accepts.has(id)) return undefined;
  const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
  const claims = claimsOf(token ?? '');
  const exchange = typeof claims.jti === 'string' && claims.jti.startsWith('xt_');
  return token && exchange && !isActor(claims) && namesOnly(claims.scope, id) ? token : undefined;
};
