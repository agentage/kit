import { type IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  type Rows,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from './test-support/exchange-auth.js';
import { exchangesOf, fakeAuth, SESSION, USER } from './test-support/cloud-host.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const bodyOf = async (req: IncomingMessage) => {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text;
};

// Host A: no platform row, a remote row for platform; core is a recording upstream on loopback.
const start = async (all = '1', rows: Partial<Rows> = {}) => {
  const core = await upstream(docOf('platform'));
  const env = {
    AGENTAGE_ISSUER: ISSUER,
    AGENTAGE_EXCHANGE_ALL: all,
    STUB_LOOPBACK_HTTP: '1',
    AGENTAGE_CORE_URL: core.address,
  };
  const auth = exchangeAuth();
  const files = { extensions: [], upstreams: [], remotes: ['platform'], ...rows };
  host = await startCloud(await cloudEnv(files, env), { fetcher: auth.fetcher });
  return { core, auth, call: host.call };
};

const COOKIE = 'better-auth.session_token=s1.sig; _ga=1';

describe('a remote api row: /api/{id}/* goes to core with a token of that id', () => {
  it.each(['1', '0'])(
    'exchange all %s: a cookie becomes Bearer xt_ of the id; no cookie, no client header leaves',
    async (all) => {
      const { core, auth, call } = await start(all);
      const headers = { cookie: COOKIE, 'x-forwarded-for': '203.0.113.9', 'user-agent': 'b' };
      const answer = await call('/api/platform/machines?limit=5', { headers });
      const seen = core.seen[0]!;
      expect([answer.status, seen.url, auth.calls[0]!.body.extension]).toEqual([
        200,
        '/api/platform/machines?limit=5',
        'platform',
      ]);
      expect(seen.headers.authorization).toBe(`Bearer ${xtOf('platform', 1)}`);
      expect(seen.headers.host).toBe(new URL(core.address).host);
      expect(seen.headers.agcid).toBe(answer.headers.agcid);
      const leaked = ['cookie', 'x-forwarded-for', 'origin'];
      expect(leaked.filter((h) => seen.headers[h] !== undefined)).toEqual([]);
      expect(seen.headers['user-agent']).not.toBe('b');
      expect(answer.headers['set-cookie']).toBeUndefined();
    }
  );

  it.each([
    ['a session JWT', `Bearer ${jwtOf({ sub: 'u1' })}`],
    ['a PAT', `Bearer aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}`, scope: 'platform:read' })}`],
  ])('%s is exchanged too: core gets only the xt_', async (_n, authorization) => {
    const { core, auth, call } = await start();
    expect((await call('/api/platform/x', { headers: { authorization } })).status).toBe(200);
    expect([auth.calls.length, core.seen[0]!.headers.authorization]).toEqual([
      1,
      `Bearer ${xtOf('platform', 1)}`,
    ]);
  });

  it('an exchange token of the remote id passes as sent; one of another id is a 401 here', async () => {
    const { core, auth, call } = await start();
    const xt = (scope: string) => `aga_${jwtOf({ jti: `xt_${'9'.repeat(20)}`, scope })}`;
    const own = { authorization: `Bearer ${xt('platform:read')}` };
    expect((await call('/api/platform/x', { headers: own })).status).toBe(200);
    const other = { authorization: `Bearer ${xt('memory:read')}` };
    expect((await call('/api/platform/x', { headers: other })).status).toBe(401);
    const sent = core.seen.map((s) => s.headers.authorization);
    expect([auth.calls.length, sent]).toEqual([0, [own.authorization]]);
  });

  it('no credential goes with none: core decides (a public route)', async () => {
    const { core, auth, call } = await start();
    expect((await call('/api/platform/x')).status).toBe(200);
    expect([auth.calls.length, core.seen[0]!.headers.authorization]).toEqual([0, undefined]);
  });

  it.each(['/api/memory/x', '/mcp/platform', '/app/platform/a.js'])(
    '%s: no remote api row, a 404 as today; core is never called',
    async (path) => {
      const { core, call } = await start();
      expect((await call(path, { headers: { cookie: COOKIE } })).status).toBe(404);
      expect(core.seen).toEqual([]);
    }
  );

  it('a cookie write from a foreign page is a 403 on this host; auth and core never asked', async () => {
    const { core, auth, call } = await start();
    const headers = {
      cookie: COOKIE,
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    };
    const answer = await call('/api/platform/x', { method: 'PUT', headers });
    expect([answer.status, auth.calls.length, core.seen.length]).toEqual([403, 0, 0]);
  });

  it('core down: 503 with Retry-After', async () => {
    const { core, call } = await start();
    core.server.closeAllConnections();
    await new Promise((resolve) => core.server.close(resolve));
    const answer = await call('/api/platform/x', { headers: { cookie: COOKIE } });
    expect([answer.status, answer.headers['retry-after']]).toEqual([503, '5']);
  });

  it('a write: body, content type and If-Match go; status, envelope and cache headers come back', async () => {
    const { core, call } = await start();
    const got: { body?: string; ifMatch?: string | string[] } = {};
    const envelope = JSON.stringify({ success: false, error: { code: 'X', agcid: 'core-1' } });
    core.custom = (req, res) => {
      void bodyOf(req).then((body) => {
        Object.assign(got, { body, ifMatch: req.headers['if-match'] });
        const sent = { 'content-type': 'application/json', etag: '"e2"', 'retry-after': '7' };
        const more = { 'cache-control': 'no-store', 'set-cookie': 'a=1', location: '/x' };
        res.writeHead(412, { ...sent, ...more }).end(envelope);
      });
      return true;
    };
    const headers = {
      cookie: COOKIE,
      origin: OWN,
      'content-type': 'application/json',
      'if-match': '"e1"',
    };
    const answer = await call('/api/platform/preferences/shell', {
      method: 'PUT',
      headers,
      body: '{"a":1}',
    });
    expect([got.body, got.ifMatch]).toEqual(['{"a":1}', '"e1"']);
    expect([answer.status, answer.body, answer.headers.etag]).toEqual([412, envelope, '"e2"']);
    expect([answer.headers['cache-control'], answer.headers['retry-after']]).toEqual([
      'no-store',
      '7',
    ]);
    expect([answer.headers['set-cookie'], answer.headers.location]).toEqual([undefined, undefined]);
  });

  it('a redirect of core is never followed nor sent on: 502', async () => {
    const { core, call } = await start();
    core.custom = (_req, res) => (
      res.writeHead(302, { location: 'https://x.example/' }).end(),
      true
    );
    expect((await call('/api/platform/x')).status).toBe(502);
  });

  it('a body over 1 MB: 413, core never called', async () => {
    const { core, call } = await start();
    const headers = { 'content-type': 'text/plain', origin: OWN };
    const answer = await call('/api/platform/x', {
      method: 'POST',
      headers,
      body: 'a'.repeat(1_000_001),
    });
    expect([answer.status, core.seen.length]).toEqual([413, 0]);
  });
});

describe('a remote api row on a host of the admin role (access key)', () => {
  const ACCESS = { role: 'admin', else: 'https://platform.next.agentage.io/' };
  const startAdmin = async (role?: string) => {
    const core = await upstream(docOf('platform'));
    const auth = fakeAuth();
    auth.user = { ...USER, ...(role && { role }) };
    const env = {
      AGENTAGE_ISSUER: ISSUER,
      STUB_LOOPBACK_HTTP: '1',
      AGENTAGE_CORE_URL: core.address,
    };
    const files = { extensions: [], upstreams: [], remotes: ['platform'], access: ACCESS };
    host = await startCloud(await cloudEnv(files, env), { fetcher: auth.fetcher });
    return { core, auth, call: host.call };
  };
  const headers = { cookie: SESSION, accept: 'application/json' };

  it('a signed-in user with no admin role: 403 here, no exchange, core never called', async () => {
    const { core, auth, call } = await startAdmin();
    expect((await call('/api/platform/x', { headers })).status).toBe(403);
    expect([exchangesOf(auth).length, core.seen.length]).toEqual([0, 0]);
  });

  it('an admin: the exchange of platform, then core', async () => {
    const { core, auth, call } = await startAdmin('admin');
    expect((await call('/api/platform/x', { headers })).status).toBe(200);
    expect([exchangesOf(auth).length, core.seen.length]).toEqual([1, 1]);
  });
});

describe('the start refuses a remote api row it cannot serve', () => {
  it.each([
    ['no AGENTAGE_CORE_URL', {}, { AGENTAGE_CORE_URL: undefined }, /need AGENTAGE_CORE_URL/],
    ['core is this host', {}, { AGENTAGE_CORE_URL: OWN }, /is this host/],
    [
      'an id that is a row here',
      {
        extensions: [{ id: 'platform' }],
        upstreams: [{ id: 'platform', address: 'http://p:3000' }],
      },
      {},
      /platform is a row of this host/,
    ],
  ])('%s', async (_n, rows, env, error) => {
    const files = { extensions: [], upstreams: [], remotes: ['platform'], ...rows };
    const base = await cloudEnv(files, { AGENTAGE_ISSUER: ISSUER });
    await expect(startCloud({ ...base, ...env })).rejects.toThrow(error);
  });
});
