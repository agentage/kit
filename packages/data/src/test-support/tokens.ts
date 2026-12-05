import { randomBytes } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { AUDIENCE, ISSUER } from './fixture.js';

// A test JWKS of one key; `forged` is a second key the set does not hold.
const pair = await generateKeyPair('EdDSA');
const forged = await generateKeyPair('EdDSA');
export const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'EdDSA' }],
});

// An exchange token as auth mints it; `claims` and `header` change one thing for a refusal case.
export const token = async (
  claims: JWTPayload = {},
  { typ = 'at+jwt', key = pair.privateKey, life = 300 } = {}
): Promise<string> => {
  const now = Math.floor(Date.now() / 1000);
  const base = { iss: ISSUER, aud: AUDIENCE, sub: 'user-1', scope: 'notes:write', iat: now };
  const body = { ...base, exp: now + life, jti: `xt_${randomBytes(10).toString('hex')}` };
  const jwt = await new SignJWT({ ...body, ...claims })
    .setProtectedHeader({ alg: 'EdDSA', typ, kid: 'k1' })
    .sign(key);
  return `Bearer aga_${jwt}`;
};

export const forgedKey = forged.privateKey;
