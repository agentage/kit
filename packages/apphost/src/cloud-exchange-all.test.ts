import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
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

const start = async (status?: (input: string) => number, flag = '1') => {
  const cloud = await upstream(docOf('cloud'));
  const extensions = [{ id: 'cloud', expose: { api: 'public', mcp: 'public' } }];
  const upstreams = [{ id: 'cloud', address: cloud.address }];
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: flag };
  const auth = exchangeAuth(status);
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), {
    fetcher: auth.fetcher,
  });
  return { cloud, auth, call: host.call };
};

const PAT = `aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}`, scope: 'cloud:read other:write' })}`;
const XT = `aga_${jwtOf({ jti: `xt_${'b'.repeat(20)}`, scope: 'cloud:write' })}`;
const basic = (token: string) => `Basic ${Buffer.from(`git:${token}`).toString('base64')}`;
const INPUTS = {
  'session-jwt': `Bearer ${jwtOf({ sub: 'u1', role: 'admin' })}`,
  'jwt-pat': `Bearer ${PAT}`,
  'opaque-bearer': 'Bearer opaqueOauthAccessToken0123',
  basic: basic(PAT),
};
const PATHS = ['/api/cloud/x', '/mcp/cloud', '/files/cloud/info/refs', '/connector/cloud'];
const CASES = PATHS.flatMap((path) => Object.entries(INPUTS).map(([kind, h]) => [path, kind, h]));

describe('AGENTAGE_EXCHANGE_ALL=1: every credential becomes a token of one id (D5)', () => {
  it.each(CASES)(
    '%s with %s: the part gets only Bearer aga_<xt> of cloud',
    async (path, kind, h) => {
      const { cloud, auth, call } = await start();
      const answer = await call(path!, {
        headers: { authorization: h!, cookie: 'better-auth.session_token=s1; _ga=1' },
      });
      const admin = path!.startsWith('/api/') && kind === 'session-jwt';
      const { headers } = cloud.seen[0]!;
      expect([answer.status, auth.calls[0]!.body.access]).toEqual([
        200,
        admin ? 'admin' : undefined,
      ]);
      expect([headers.authorization, headers.cookie]).toEqual([
        `Bearer ${xtOf('cloud', 1)}`,
        undefined,
      ]);
      expect(JSON.stringify(headers)).not.toContain(h!.split(' ')[1]);
    }
  );

  it('a cookie on /api asks admin as today; /mcp drops it; a record gets no credential', async () => {
    const { cloud, auth, call } = await start();
    const cookie = 'better-auth.session_token=s1.sig; _ga=1';
    await call('/api/cloud/x', { headers: { cookie } });
    await call('/mcp/cloud', { headers: { cookie } });
    const pat = { authorization: `Bearer ${PAT}`, cookie };
    await call('/.well-known/oauth-protected-resource/mcp/cloud', { headers: pat });
    expect(auth.calls.map((c) => c.body.access)).toEqual(['admin']);
    const seen = cloud.seen.map((s) => [s.headers.authorization, s.headers.cookie]);
    expect(seen).toEqual([
      [`Bearer ${xtOf('cloud', 1)}`, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it('a replayed xt_ token off /api (also as a git password) is a 401 at the router, auth never asked', async () => {
    const { cloud, auth, call } = await start();
    const sent = [`Bearer ${XT}`, basic(XT), 'Bearer', 'Digest x'];
    for (const authorization of sent)
      expect((await call('/files/cloud/x', { headers: { authorization } })).status).toBe(401);
    expect([auth.calls.length, cloud.seen.length]).toEqual([0, 0]);
  });

  it('ten parallel calls of one PAT share one exchange; another path of the id reuses it', async () => {
    const { cloud, auth, call } = await start();
    const headers = { authorization: `Bearer ${PAT}` };
    auth.state.delayMs = 100;
    await Promise.all(Array.from({ length: 10 }, () => call('/mcp/cloud', { headers })));
    await call('/api/cloud/x', { headers });
    expect([auth.calls.length, cloud.seen.length]).toEqual([1, 11]);
  });
});

const CHALLENGE = `Bearer resource_metadata="${OWN}/.well-known/oauth-protected-resource`;

describe('a refused credential is answered by the router, never sent on anonymous', () => {
  it.each([
    ['/mcp/cloud', 401, 'UNAUTHORIZED', `${CHALLENGE}/mcp/cloud"`],
    ['/connector/cloud', 401, 'UNAUTHORIZED', `${CHALLENGE}/connector/cloud"`],
    ['/api/cloud/x', 401, 'UNAUTHORIZED', `${CHALLENGE}"`],
    ['/files/cloud/info/refs', 401, 'UNAUTHORIZED', 'Basic realm="agentage"'],
    ['/mcp/cloud', 403, 'FORBIDDEN', undefined],
  ])('%s, auth %s: %s with the part challenge', async (path, status, code, challenge) => {
    const { cloud, call } = await start(() => status);
    const answer = await call(path, { headers: { authorization: `Bearer ${PAT}` } });
    expect([answer.status, JSON.parse(answer.body).error.code]).toEqual([status, code]);
    expect(answer.headers['www-authenticate']).toBe(challenge);
    expect(answer.headers['access-control-allow-origin']).toBe('*');
    expect(cloud.seen).toHaveLength(0);
  });

  it('auth 429 is a 429 with Retry-After; auth down or 5xx is a 503, never a 401', async () => {
    let status = 429;
    const { cloud, auth, call } = await start(() => status);
    auth.state.retryAfter = '42';
    const headers = { authorization: `Bearer ${PAT}` };
    const limited = await call('/mcp/cloud', { headers });
    expect([limited.status, limited.headers['retry-after']]).toEqual([429, '42']);
    status = 502;
    expect((await call('/mcp/cloud', { headers })).status).toBe(503);
    status = 0;
    expect((await call('/mcp/cloud', { headers })).status).toBe(503);
    expect(cloud.seen).toHaveLength(0);
  });

  it('flag off: today, a PAT passes to /mcp as sent and auth is not asked', async () => {
    const { cloud, auth, call } = await start(undefined, '0');
    await call('/mcp/cloud', { headers: { authorization: `Bearer ${PAT}` } });
    expect([cloud.seen[0]!.headers.authorization, auth.calls.length]).toEqual([`Bearer ${PAT}`, 0]);
  });
});
