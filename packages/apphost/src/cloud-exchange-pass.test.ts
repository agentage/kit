import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Rows,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from './test-support/exchange-auth.js';

const hosts: Started[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stop()));
  closeUpstreams();
});

const start = async (accepts?: string[], issuer = true) => {
  const platform = await upstream(docOf('platform', ['api', 'mcp']));
  const extensions: Rows['extensions'] = [
    { id: 'platform', expose: { api: 'public', mcp: 'public' } },
    { id: 'memory', expose: { api: 'public' } },
  ];
  const upstreams = [
    { id: 'platform', address: platform.address },
    { id: 'memory', address: platform.address },
  ];
  const env = { AGENTAGE_EXCHANGE_ALL: '1', ...(issuer && { AGENTAGE_ISSUER: ISSUER }) };
  const auth = exchangeAuth();
  const files: Rows = { extensions, upstreams, ...(accepts && { accepts }) };
  const host = await startCloud(await cloudEnv(files, env), { fetcher: auth.fetcher });
  hosts.push(host);
  return { platform, auth, call: host.call };
};

const xt = (claims: object) => `aga_${jwtOf({ jti: `xt_${'e'.repeat(20)}`, ...claims })}`;
const basic = (token: string) => `Basic ${Buffer.from(`git:${token}`).toString('base64')}`;
const COOKIE = 'better-auth.session_token=s1.sig';
const READ = xt({ scope: 'platform:read', sub: 'u1', via: 'session' });

describe('an exchange token passes as sent only for an id the host accepts', () => {
  it.each(['read', 'write', 'admin'])(
    'accepts platform, platform:%s on /api: the part gets it unchanged, no auth call, no cookie',
    async (verb) => {
      const { platform, auth, call } = await start(['platform']);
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

  it('accepts platform, on /mcp: the part gets it unchanged, no auth call, no cookie', async () => {
    const { platform, auth, call } = await start(['platform']);
    const headers = { authorization: `Bearer ${READ}`, cookie: COOKIE };
    const answer = await call('/mcp/platform', { method: 'POST', headers });
    const seen = platform.seen[0]!.headers;
    expect([answer.status, seen.authorization, seen.cookie, auth.calls.length]).toEqual([
      200,
      `Bearer ${READ}`,
      undefined,
      0,
    ]);
  });

  const PATHS = ['/api/platform/x', '/mcp/platform'];
  it.each(
    [undefined, [], ['memory']].flatMap((acc) => PATHS.map((path) => [acc ?? 'no key', path, acc]))
  )('accepts %j, %s: an xt_ of platform is a 401', async (_n, path, acc) => {
    const { platform, auth, call } = await start(acc as string[] | undefined);
    const answer = await call(path as string, { headers: { authorization: `Bearer ${READ}` } });
    expect([answer.status, auth.calls.length, platform.seen.length]).toEqual([401, 0, 0]);
  });

  it.each([
    ['an actor token (via actor)', xt({ scope: 'platform:write', via: 'actor' })],
    ['an actor token (act claim)', xt({ scope: 'platform:read', act: { sub: 'ext:platform' } })],
    ['another id', xt({ scope: 'memory:read' })],
    ['an id that starts the same', xt({ scope: 'platform-x:read' })],
    ['a scope list', xt({ scope: 'platform:read memory:read' })],
    ['a scope array', xt({ scope: ['platform:read'] })],
    ['an unknown verb', xt({ scope: 'platform:owner' })],
    ['the id with no verb', xt({ scope: 'platform' })],
    ['no scope', xt({})],
    ['the plain admin scope', xt({ scope: 'admin' }), ['/mcp/platform']],
  ])('accepts platform, %s: a 401, auth never asked', async (_n, token, paths = PATHS) => {
    const { platform, auth, call } = await start(['platform']);
    const headers = { authorization: `Bearer ${token}` };
    for (const path of paths) expect((await call(path, { headers })).status).toBe(401);
    expect([auth.calls.length, platform.seen.length]).toEqual([0, 0]);
  });

  it.each([
    ['no aga_ prefix', `Bearer ${READ.slice(4)}`, '/api/platform/x'],
    ['on /mcp with no aga_ prefix', `Bearer ${READ.slice(4)}`, '/mcp/platform'],
    ['on /mcp as a git password', basic(READ), '/mcp/platform'],
    ['on /files', `Bearer ${READ}`, '/files/platform/x'],
    ['on /connector', `Bearer ${READ}`, '/connector/platform'],
    ['as a git password', basic(READ), '/api/platform/x'],
  ])('accepts platform, %s: a 401', async (_n, authorization, path) => {
    const { platform, auth, call } = await start(['platform']);
    expect((await call(path, { headers: { authorization } })).status).toBe(401);
    expect([auth.calls.length, platform.seen.length]).toEqual([0, 0]);
  });

  it.each([
    ['no JSON object', `aga_e30.${Buffer.from('[1]').toString('base64url')}.c2ln`],
    ['no JSON', 'aga_e30.bm90LWpzb24.c2ln'],
  ])(
    'accepts platform, a payload that is %s: never passed as sent, auth decides',
    async (_n, t) => {
      const { platform, auth, call } = await start(['platform']);
      await call('/api/platform/x', { headers: { authorization: `Bearer ${t}` } });
      const sent = platform.seen.map((x) => x.headers.authorization);
      expect([auth.calls.length, sent]).toEqual([1, [`Bearer ${xtOf('platform', 1)}`]]);
    }
  );

  it('a host with no sign-in refuses it like any credential', async () => {
    const { platform, call } = await start(undefined, false);
    const answer = await call('/api/platform/x', { headers: { authorization: `Bearer ${READ}` } });
    expect([answer.status, platform.seen.length]).toEqual([401, 0]);
  });

  it('a token that is no exchange token (a PAT jti) is exchanged as before', async () => {
    const { platform, auth, call } = await start(['platform']);
    const pat = `aga_${jwtOf({ jti: `tok_${'f'.repeat(20)}`, scope: 'platform:read' })}`;
    await call('/api/platform/x', { headers: { authorization: `Bearer ${pat}` } });
    const seen = platform.seen[0]!.headers.authorization;
    expect([auth.calls.length, seen]).toEqual([1, `Bearer ${xtOf('platform', 1)}`]);
  });
});

// Host A forwards its remote row to host B (core); B passes the token only with accepts.
const pair = async (accepts?: string[]) => {
  const part = await upstream(docOf('platform', ['api']));
  const local = { STUB_LOOPBACK_HTTP: '1', AGENTAGE_ISSUER: ISSUER };
  const coreRows = {
    extensions: [{ id: 'platform', expose: { api: 'public' } }],
    upstreams: [{ id: 'platform', address: part.address }],
    ...(accepts && { accepts }),
  };
  const coreEnv = { ...local, AGENTAGE_EXCHANGE_ALL: '1' };
  const core = await startCloud(await cloudEnv(coreRows, coreEnv), {
    fetcher: exchangeAuth().fetcher,
  });
  hosts.push(core);
  const auth = exchangeAuth();
  const aRows = { extensions: [], upstreams: [], remotes: ['platform'] };
  const aEnv = { ...local, AGENTAGE_CORE_URL: `http://127.0.0.1:${core.port}` };
  const a = await startCloud(await cloudEnv(aRows, aEnv), { fetcher: auth.fetcher });
  hosts.push(a);
  return { part, auth, a };
};

describe('the forward of a remote row reaches the part of core only where core accepts the id', () => {
  it('core accepts platform: the cookie on A becomes the xt_ the part of core gets', async () => {
    const { part, auth, a } = await pair(['platform']);
    const answer = await a.call('/api/platform/x', { headers: { cookie: COOKIE } });
    expect([answer.status, auth.calls[0]!.body.extension]).toEqual([200, 'platform']);
    expect(part.seen[0]!.headers.authorization).toBe(`Bearer ${xtOf('platform', 1)}`);
  });

  it('core with no accepts key: 401 from core, the part never reached', async () => {
    const { part, a } = await pair();
    const answer = await a.call('/api/platform/x', { headers: { cookie: COOKIE } });
    expect([answer.status, part.seen.length]).toEqual([401, 0]);
  });
});

describe('the start refuses an accepts key it cannot keep', () => {
  it.each([
    ['an id that is no row', { accepts: ['market'] }, {}, /market is no row of this host/],
    ['an id listed twice', { accepts: ['platform', 'platform'] }, {}, /listed twice/],
    [
      'the exchange off',
      { accepts: ['platform'] },
      { AGENTAGE_EXCHANGE_ALL: '0' },
      /needs AGENTAGE_EXCHANGE_ALL=1/,
    ],
    [
      'no sign-in service',
      { accepts: ['platform'] },
      { AGENTAGE_ISSUER: '' },
      /and AGENTAGE_ISSUER/,
    ],
  ])('%s', async (_n, rows, env, error) => {
    const files = {
      extensions: [{ id: 'platform' }],
      upstreams: [{ id: 'platform', address: 'http://p:3000' }],
      ...rows,
    };
    const base = await cloudEnv(files, { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' });
    await expect(startCloud({ ...base, ...env })).rejects.toThrow(error);
  });
});
