import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordedLog } from '../test-support/http.js';
import {
  AUDIENCE,
  claimsOf,
  ORIGIN,
  startIssuer,
  type TestIssuer,
} from '../test-support/issuer.js';
import { createRevokedList } from './revoked.js';
import { tokenIdOf, withJti, type Caller, type TokenCheck } from './token-check.js';
import { createTokenCheck, remoteKeys } from './verify-token.js';

const caller = (): Caller => ({ sub: 'usr_1', scopes: ['probe:read'] });

describe('tokenIdOf', () => {
  it('reads the jti of a verified caller', () => {
    expect(tokenIdOf(withJti(caller(), 'jti_1'))).toBe('jti_1');
  });

  it('is undefined for a caller with no jti, a null caller and a forged object', () => {
    expect(tokenIdOf(withJti(caller(), undefined))).toBeUndefined();
    expect(tokenIdOf(null)).toBeUndefined();
    expect(tokenIdOf(undefined)).toBeUndefined();
    expect(tokenIdOf({ ...withJti(caller(), 'jti_1') })).toBeUndefined();
  });
});

describe('tokenIdOf on the caller of the token check (the one check of tools and routes)', () => {
  let issuer: TestIssuer;
  let check: TokenCheck;
  beforeEach(async () => {
    issuer = await startIssuer();
    const revoked = createRevokedList(issuer.url, recordedLog().log, () => 1_000_000);
    await revoked.refresh();
    const deps = { issuer: issuer.url, audience: AUDIENCE, id: 'probe', origin: ORIGIN, revoked };
    check = createTokenCheck({ ...deps, keys: remoteKeys(issuer.url).keys });
  });
  afterEach(() => issuer.close());

  const signed = async (claims: Record<string, unknown>) => {
    const iat = Math.floor(Date.now() / 1000);
    const base = { iss: issuer.url, aud: AUDIENCE, sub: 'usr_1', scope: 'probe:read', iat };
    const jwt = await new SignJWT({ ...base, exp: iat + 300, ...claims })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: issuer.keys.kid })
      .sign(issuer.keys.privateKey);
    return `Bearer aga_${jwt}`;
  };

  it('a token with a jti gives it; a token with none gives undefined', async () => {
    const bearer = await issuer.bearer({ scope: 'probe:read' });
    expect(tokenIdOf(await check(bearer, 'read'))).toBe(String(claimsOf(bearer)['jti']));
    expect(tokenIdOf(await check(await signed({}), 'read'))).toBeUndefined();
  });

  it('an exchange token of a personal token gives the id of the personal token', async () => {
    const jti = `xt_${'a'.repeat(20)}`;
    const pat = `tok_${'b'.repeat(20)}`;
    const idOf = async (claims: Record<string, unknown>) =>
      tokenIdOf(await check(await signed(claims), 'read'));
    expect(await idOf({ jti, via: 'pat', pat })).toBe(pat);
    expect(await idOf({ jti, via: 'pat' })).toBe(jti);
    expect(await idOf({ jti, via: 'session', pat })).toBe(jti);
    expect(await idOf({ jti, via: 'pat', pat: 'other' })).toBe(jti);
    expect(await idOf({ jti: 'tok_own', via: 'pat', pat })).toBe('tok_own');
  });

  it('a revoke of the personal token refuses the exchange tokens made from it', async () => {
    const pat = `tok_${'b'.repeat(20)}`;
    const ids = new Set<string>();
    const revoked = { has: (id: string) => ids.has(id), loaded: () => true, fresh: () => true };
    const deps = { issuer: issuer.url, audience: AUDIENCE, id: 'probe', origin: ORIGIN, revoked };
    const guarded = createTokenCheck({ ...deps, keys: remoteKeys(issuer.url).keys });
    const swapped = await signed({ jti: `xt_${'a'.repeat(20)}`, via: 'pat', pat });
    expect(await guarded(swapped, 'read')).not.toBeNull();
    ids.add(pat);
    await expect(guarded(swapped, 'read')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Token revoked',
    });
  });
});
