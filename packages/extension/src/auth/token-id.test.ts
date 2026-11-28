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

  it('a token with a jti gives it; a token with none gives undefined', async () => {
    const bearer = await issuer.bearer({ scope: 'probe:read' });
    expect(tokenIdOf(await check(bearer, 'read'))).toBe(String(claimsOf(bearer)['jti']));
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer.url, aud: AUDIENCE, sub: 'usr_1', scope: 'probe:read', iat };
    const jwt = await new SignJWT({ ...claims, exp: iat + 600 })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: issuer.keys.kid })
      .sign(issuer.keys.privateKey);
    expect(tokenIdOf(await check(`Bearer aga_${jwt}`, 'read'))).toBeUndefined();
  });
});
