import { type CloudRequest } from './cloud-credentials.js';
import { claimsOf } from './cloud-ingest.js';

const BEARER = /^bearer\s+(aga_[\w-]+\.[\w-]+\.[\w-]+)$/i;
const VERBS = new Set(['read', 'write', 'admin']);

const namesOnly = (scope: unknown, id: string) =>
  typeof scope === 'string' && scope.startsWith(`${id}:`) && VERBS.has(scope.slice(id.length + 1));

// Unverified on purpose: an xt_ of exactly `<id>:<verb>` goes to the part of id, which verifies it.
// The router of another host sends it on the forward of a remote api row.
export const exchangeTokenOf = (req: CloudRequest, id: string): string | undefined => {
  const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
  const { jti, scope } = claimsOf(token ?? '');
  const exchange = typeof jti === 'string' && jti.startsWith('xt_');
  return token && exchange && namesOnly(scope, id) ? token : undefined;
};
