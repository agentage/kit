import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const start = async (issuer = true) => {
  const platform = await upstream(docOf('platform', ['api', 'mcp']));
  const extensions = [{ id: 'platform', expose: { api: 'public', mcp: 'public' } }];
  const upstreams = [{ id: 'platform', address: platform.address }];
  const env = { AGENTAGE_EXCHANGE_ALL: '1', ...(issuer && { AGENTAGE_ISSUER: ISSUER }) };
  const auth = exchangeAuth();
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), {
    fetcher: auth.fetcher,
  });
  return { platform, auth, call: host.call };
};

const xt = (claims: object) => `aga_${jwtOf({ jti: `xt_${'e'.repeat(20)}`, ...claims })}`;
const basic = (token: string) => `Basic ${Buffer.from(`git:${token}`).toString('base64')}`;
const COOKIE = 'better-auth.session_token=s1.sig';

describe('an exchange token of exactly the route id passes as sent (a forward of a remote row)', () => {
  it.each(['read', 'write', 'admin'])(
    'platform:%s on /api: the part gets it unchanged, auth is never asked, no cookie',
    async (verb) => {
      const { platform, auth, call } = await start();
      const token = xt({ scope: `platform:${verb}`, sub: 'u1', via: 'session' });
      const headers = { authorization: `Bearer ${token}`, cookie: COOKIE };
      const answer = await call('/api/platform/machines', { method: 'PUT', headers });
      const seen = platform.seen[0]!.headers;
      expect([answer.status, seen.authorization, seen.cookie, auth.calls.length]).toEqual([
        200,
        `Bearer ${token}`,
        undefined,
        0,
      ]);
    }
  );

  it.each([
    ['another id', `Bearer ${xt({ scope: 'memory:read' })}`, '/api/platform/x'],
    ['an id that starts the same', `Bearer ${xt({ scope: 'platform-x:read' })}`, '/api/platform/x'],
    ['a scope list', `Bearer ${xt({ scope: 'platform:read memory:read' })}`, '/api/platform/x'],
    ['a scope array', `Bearer ${xt({ scope: ['platform:read'] })}`, '/api/platform/x'],
    ['an unknown verb', `Bearer ${xt({ scope: 'platform:owner' })}`, '/api/platform/x'],
    ['the id with no verb', `Bearer ${xt({ scope: 'platform' })}`, '/api/platform/x'],
    ['no scope', `Bearer ${xt({})}`, '/api/platform/x'],
    ['no aga_ prefix', `Bearer ${xt({ scope: 'platform:read' }).slice(4)}`, '/api/platform/x'],
    ['on /mcp', `Bearer ${xt({ scope: 'platform:read' })}`, '/mcp/platform'],
    ['on /files', `Bearer ${xt({ scope: 'platform:read' })}`, '/files/platform/x'],
    ['as a git password', basic(xt({ scope: 'platform:read' })), '/api/platform/x'],
  ])(
    '%s: still a 401, auth never asked, the part never reached',
    async (_n, authorization, path) => {
      const { platform, auth, call } = await start();
      expect((await call(path, { headers: { authorization } })).status).toBe(401);
      expect([auth.calls.length, platform.seen.length]).toEqual([0, 0]);
    }
  );

  it('a host with no sign-in refuses it like any credential', async () => {
    const { platform, call } = await start(false);
    const authorization = `Bearer ${xt({ scope: 'platform:read' })}`;
    const answer = await call('/api/platform/x', { headers: { authorization } });
    expect([answer.status, platform.seen.length]).toEqual([401, 0]);
  });

  it('a token that is no exchange token (a PAT jti) is exchanged as before', async () => {
    const { platform, auth, call } = await start();
    const pat = `aga_${jwtOf({ jti: `tok_${'f'.repeat(20)}`, scope: 'platform:read' })}`;
    await call('/api/platform/x', { headers: { authorization: `Bearer ${pat}` } });
    const seen = platform.seen[0]!.headers.authorization;
    expect([auth.calls.length, seen]).toEqual([1, `Bearer ${xtOf('platform', 1)}`]);
  });
});
