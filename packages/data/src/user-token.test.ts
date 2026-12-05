import { describe, expect, it } from 'vitest';
import { remoteKeys } from '@agentage/extension/internal';
import { checkUserToken, type DataAccess, type UserTokenDeps } from './user-token.js';
import { AUDIENCE, ISSUER } from './test-support/fixture.js';
import { keys, token } from './test-support/tokens.js';

const deps: UserTokenDeps = { issuer: ISSUER, audience: AUDIENCE, keys };
const check = async (authorization: string, access: DataAccess = 'read', d = deps) =>
  checkUserToken(authorization, 'notes', access, d).then(
    (user) => user,
    (err: { status: number; code: string; message: string }) => [err.status, err.code, err.message]
  );

describe('checkUserToken (spec 4.2, in order)', () => {
  it('gives the sub, the verb, the jti and the end of an exchange token', async () => {
    const user = await check(await token({ sub: 'u_2' }));
    expect(user).toMatchObject({ sub: 'u_2', verb: 'write', jti: expect.stringMatching(/^xt_/) });
  });

  it('401: the form, typ, iss, aud (exact, one string), iat, life, jti', async () => {
    const now = Math.floor(Date.now() / 1000);
    const cases = [
      (await token()).replace('Bearer ', 'Basic '),
      `${await token()} x`,
      await token({}, { typ: 'JWT' }),
      await token({ iss: 'https://other.example.org' }),
      await token({ aud: 'other' }),
      await token({ aud: [AUDIENCE, 'other'] }),
      await token({ iat: undefined }),
      await token({ iat: now - 1, exp: now + 300 }),
      await token({ iat: now + 31_536_000, exp: now + 31_536_300 }),
      await token({ iat: now + 60, exp: now + 360 }),
      await token({ jti: 'xt_short' }),
    ];
    for (const authorization of cases) expect(await check(authorization)).toContain(401);
  });

  it('401 TOKEN_ENDED for an ended token, with no grace', async () => {
    const now = Math.floor(Date.now() / 1000);
    const ended = await token({ iat: now - 200, exp: now - 1 });
    expect(await check(ended)).toEqual([401, 'TOKEN_ENDED', 'Token ended']);
  });

  it('a token that is not xt_ is 401 even with a wrong scope; then 403 for scope, verb, sub', async () => {
    expect(await check(await token({ jti: `tok_${'a'.repeat(20)}`, scope: 'x:write' }))).toContain(
      401
    );
    const forbidden = [
      [await token({ scope: 'notes:read notes:write' }), 'read'],
      [await token({ scope: 'notes:owner' }), 'read'],
      [await token({ scope: 'notes:read:x' }), 'read'],
      [await token({ scope: 'notes:read' }), 'write'],
      [await token({ scope: 'notes:write' }), 'admin'],
      [await token({ sub: '_global' }), 'read'],
      [await token({ sub: '../u' }), 'read'],
    ] as const;
    for (const [authorization, access] of forbidden)
      expect(await check(authorization, access)).toContain(403);
    expect(await check(await token({ scope: 'notes:admin' }), 'admin')).toMatchObject({
      verb: 'admin',
    });
  });

  it('a key set that cannot be read is 503, never 401', async () => {
    const down = { ...deps, keys: remoteKeys('http://127.0.0.1:9').keys };
    expect(await check(await token(), 'read', down)).toEqual(
      expect.arrayContaining([503, 'UNAVAILABLE'])
    );
  });
});
