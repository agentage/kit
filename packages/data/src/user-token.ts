import { type RequestHandler, type Response } from 'express';
import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { fail, rank } from '@agentage/extension/internal';
import { keyOf } from './keys.js';

// The verb a data call needs: read for a read-only open, write for a change, admin for admin().
export type DataAccess = 'read' | 'write' | 'admin';
export type UserCaller = { sub: string; verb: DataAccess; jti: string; exp: number };
export type UserTokenDeps = { issuer: string; audience: string; keys: JWTVerifyGetKey };

// Only an exchange token: 5 minutes or less, so a replay window stays at 5 minutes (spec 5).
const MAX_LIFE_S = 300;
// maxTokenAge also refuses an iat in the future, so a token cannot be minted ahead of its life.
const VERIFY = {
  algorithms: ['EdDSA'],
  typ: 'at+jwt',
  requiredClaims: ['exp', 'iat', 'jti'],
  maxTokenAge: `${MAX_LIFE_S}s`,
};
const ClaimsSchema = z.object({
  aud: z.string(),
  iat: z.number(),
  exp: z.number(),
  jti: z.string().regex(/^xt_[0-9a-f]{20}$/),
  scope: z.string(),
  sub: z.string(),
});
const SUB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const unauthorized = (message: string, code?: string) =>
  fail('UNAUTHORIZED', message, code ? { code } : {});

// A key set that cannot be read is already a 503 (remoteKeys); every other failure is a 401.
const verified = async (jwt: string, deps: UserTokenDeps) => {
  const options = { ...VERIFY, issuer: deps.issuer, audience: deps.audience };
  const result = await jwtVerify(jwt, deps.keys, options).catch((err: unknown) => {
    if ((err as { status?: number }).status === 503) throw err;
    if (err instanceof errors.JWTExpired) throw unauthorized('Token ended', 'TOKEN_ENDED');
    throw unauthorized('Invalid token');
  });
  const claims = ClaimsSchema.safeParse(result.payload);
  if (!claims.success || claims.data.aud !== deps.audience)
    throw unauthorized('Not an exchange token');
  if (claims.data.exp - claims.data.iat > MAX_LIFE_S) throw unauthorized('Not an exchange token');
  return claims.data;
};

// Spec 4.2 in its order: the form, the signature and claims, the life and jti, then scope and sub.
export const checkUserToken = async (
  authorization: string | undefined,
  ext: string,
  access: DataAccess,
  deps: UserTokenDeps
): Promise<UserCaller> => {
  const jwt = /^Bearer aga_([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization ?? '')?.[1];
  if (!jwt) throw unauthorized('Needs Bearer aga_<exchange token>');
  const { sub, scope, jti, exp } = await verified(jwt, deps);
  const [, id, verb] = /^([a-z][a-z0-9-]*):(read|write|admin)$/.exec(scope) ?? [];
  if (id !== ext) throw fail('FORBIDDEN', `Needs one scope of ${ext}`);
  if (rank(verb as DataAccess) < rank(access)) throw fail('FORBIDDEN', `Needs ${ext}:${access}`);
  if (!SUB.test(sub)) throw fail('FORBIDDEN', 'The user id is not a safe folder name');
  return { sub, verb: verb as DataAccess, jti, exp };
};

// After the key: the token names the same extension as the key, never another.
export const requireUser =
  (deps: UserTokenDeps, access: DataAccess): RequestHandler =>
  async (req, res, next) => {
    const user = await checkUserToken(req.get('authorization'), keyOf(res).ext, access, deps);
    res.locals['dataUser'] = user;
    next();
  };

export const userOf = (res: Response): UserCaller => res.locals['dataUser'] as UserCaller;
