import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { fail, isFailure } from '../envelope/envelope.js';
import {
  asWide,
  rank,
  retryOnce,
  scopeOf,
  VERBS,
  withJti,
  withSources,
  type Access,
  type Caller,
  type TokenCheck,
} from './token-check.js';

interface TokenCheckDeps {
  issuer: string;
  audience: string;
  id: string;
  origin: string;
  keys: JWTVerifyGetKey;
  revoked: { has(jti: string): boolean; loaded(): boolean; fresh(): boolean };
}

const VERIFY = { algorithms: ['EdDSA'], requiredClaims: ['exp'] };
const ClaimsSchema = z.object({
  sub: z.string().min(1),
  aud: z.string(),
  scope: z.string(),
  jti: z.string().optional(),
  via: z.string().optional(),
  pat: z.string().optional(),
  iat: z.number().optional(),
  exp: z.number(),
  azp: z.string().optional(),
  // A wrong shape opens nothing: never "no claim" (all sources), and no 401 for a part without sources.
  sources: z
    .array(z.string())
    .optional()
    .catch(() => []),
});
type Claims = z.infer<typeof ClaimsSchema>;

const unavailable = (message: string) => fail('UNAVAILABLE', message, { retryAfter: 5 });

const invalid = (origin: string, message = 'Invalid token', at = '') =>
  fail('UNAUTHORIZED', message, {
    headers: {
      'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${at}"`,
    },
  });

const forbidden = (scope: string) =>
  fail('FORBIDDEN', `Needs ${scope}`, {
    headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${scope}"` },
  });

// An actor token (runAs of a worker) is for the data service only, never a part route.
export const ACTOR_REFUSED = 'ACTOR_TOKEN_REFUSED';
const actorRefused = () =>
  fail('FORBIDDEN', 'An actor token is valid only at the data service', { code: ACTOR_REFUSED });

const outage = (err: unknown) => !(err instanceof errors.JWKSNoMatchingKey);

// A key set that cannot be read is an outage, never a 401; a kid it lacks is a bad token.
const keysOrOutage =
  (keys: JWTVerifyGetKey): JWTVerifyGetKey =>
  async (header, token) => {
    if (!header.kid) throw new errors.JWKSNoMatchingKey();
    return retryOnce(async () => keys(header, token), outage).catch((err: unknown) => {
      throw outage(err) ? unavailable('Token keys unavailable') : err;
    });
  };

// Read at start and again only for an unknown kid, so a known key outlives an issuer outage.
export const remoteKeys = (issuer: string) => {
  const set = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
    timeoutDuration: 3000,
    cacheMaxAge: Infinity,
  });
  const held = () => set.jwks() !== undefined;
  return { keys: keysOrOutage(set), read: () => retryOnce(set.reload), held };
};

const claimsOf = async (authorization: string, deps: TokenCheckDeps, at?: string) => {
  const [scheme = '', credential = '', ...rest] = authorization.split(' ');
  const bearer = scheme.toLowerCase() === 'bearer' && rest.length === 0;
  const jwt = bearer && credential.startsWith('aga_') ? credential : '';
  const options = { ...VERIFY, issuer: deps.issuer, audience: deps.audience };
  const verified = await jwtVerify(jwt.slice(4), deps.keys, options).catch((err: unknown) => {
    throw isFailure(err) ? err : invalid(deps.origin, undefined, at);
  });
  const claims = ClaimsSchema.safeParse(verified.payload);
  if (!claims.success || verified.protectedHeader.typ !== 'at+jwt')
    throw invalid(deps.origin, undefined, at);
  return claims.data;
};

export const grants = (scope: string, id: string, access: Access): boolean => {
  const held = new Set(scope.split(' '));
  return VERBS.some((verb) => rank(verb) >= rank(access) && held.has(`${id}:${verb}`));
};

const holdsAdmin = (claims: Claims): boolean => claims.scope.split(' ').includes('admin');

// Plain admin is held only by a short exchange token minted from a session, never a long-lived one.
const isExchange = ({ jti, via, iat, exp }: Claims): boolean =>
  jti?.startsWith('xt_') === true && via === 'session' && iat !== undefined && exp - iat <= 300;

// A token with plain admin that is no exchange token is refused everywhere, fail closed.
const allows = (claims: Claims, id: string, access: Access, wide = false) => {
  if (holdsAdmin(claims) && !isExchange(claims)) return { ok: false, own: false };
  const own = grants(claims.scope, id, access);
  return { ok: own || (wide && access === 'admin' && holdsAdmin(claims)), own };
};

// The personal token behind an exchange token, signed by auth: its revoke and its records are of that token.
const sourceOf = ({ jti, via, pat }: Claims): string | undefined =>
  jti?.startsWith('xt_') && via === 'pat' && pat?.startsWith('tok_') ? pat : undefined;

const callerFrom = (claims: Claims, wide: boolean): Caller => {
  const { sub, scope, jti, azp } = claims;
  const caller = withJti(
    { sub, scopes: scope.split(' '), ...(wide && azp && { azp }) },
    sourceOf(claims) ?? jti
  );
  withSources(caller, claims.sources);
  return wide ? asWide(caller) : caller;
};

export const createTokenCheck =
  (deps: TokenCheckDeps): TokenCheck =>
  async (authorization, access, at, wide) => {
    // optional: no bearer is anonymous, but a bearer sent is checked like read, never ignored.
    if (access === 'public' || (access === 'optional' && !authorization)) return null;
    if (!authorization) throw invalid(deps.origin, 'Missing token', at);
    const claims = await claimsOf(authorization, deps, at);
    if (claims.via === 'actor') throw actorRefused();
    const { jti } = claims;
    if (jti !== undefined && !deps.revoked.loaded()) throw unavailable('Revoked list unavailable');
    const ids = [jti, sourceOf(claims)];
    if (ids.some((id) => id !== undefined && deps.revoked.has(id)))
      throw invalid(deps.origin, 'Token revoked', at);
    const { ok, own } = allows(claims, deps.id, access, wide);
    if (!ok) throw forbidden(scopeOf(deps.id, access));
    // A stale list may miss a revoke: a change waits for a fresh one, a read does not.
    if (jti !== undefined && rank(access) >= rank('write') && !deps.revoked.fresh())
      throw unavailable('Revoked list stale');
    return callerFrom(claims, !own);
  };
