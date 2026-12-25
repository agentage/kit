import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { startOn } from '@agentage/extension/internal';
import { aliasRoutes } from './cloud-alias.js';
import { checkInstallation } from './cloud-rules.js';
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
import { exchangeAuth, ISSUER, jwtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const META = '/.well-known/oauth-protected-resource';
const ORIGIN = 'https://old.example.com';
const ALIAS = { origin: ORIGIN, path: '/mcp', to: '/mcp/probe' };
const THROUGH = { 'x-forwarded-host': 'old.example.com' };
const PART_BEARER = `Bearer resource_metadata="${OWN}${META}/mcp/probe"`;
const ALIAS_BEARER = `Bearer resource_metadata="${ORIGIN}${META}/mcp"`;
const SCOPE_BEARER = 'Bearer error="insufficient_scope", scope="probe:write"';
const PART_DOCUMENT = {
  resource: `${OWN}/mcp/probe`,
  authorization_servers: [ISSUER],
  scopes_supported: ['probe:read', 'probe:write'],
  bearer_methods_supported: ['header'],
};
const PAT = `aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}`, scope: 'probe:read' })}`;

// probe and other: a part that sends its own 401 with no token, and a 403 with one.
const start = async (aliases: Rows['aliases'] | null = [ALIAS], expose = 'public', auth = 201) => {
  const probe = await upstream(docOf('probe', ['mcp']));
  const other = await upstream(docOf('other', ['mcp']));
  probe.custom = other.custom = (req, res) => {
    const json = { 'content-type': 'application/json' };
    if (req.url === `${META}/mcp/probe`)
      return (res.writeHead(200, json).end(JSON.stringify(PART_DOCUMENT)), true);
    if (!req.url?.startsWith('/mcp/')) return false;
    const [status, challenge] = req.headers.authorization
      ? [403, SCOPE_BEARER]
      : [401, PART_BEARER];
    res.writeHead(status, { ...json, 'WWW-Authenticate': challenge }).end('{"success":false}');
    return true;
  };
  const rows: Rows = {
    extensions: [
      { id: 'probe', expose: { mcp: expose } },
      { id: 'other', expose: { mcp: 'public' } },
    ],
    upstreams: [
      { id: 'probe', address: probe.address },
      { id: 'other', address: other.address },
    ],
    gateway: { enabled: true, sources: ['probe'] },
    ...(aliases && { aliases }),
  };
  const env = await cloudEnv(rows, { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' });
  host = await startCloud(env, { fetcher: exchangeAuth(() => auth).fetcher });
  const { call, refresh } = host;
  const post = async (path: string, headers: Record<string, string>) => {
    const res = await call(path, { method: 'POST', headers, body: '{}' });
    return [res.status, res.headers['www-authenticate']];
  };
  const document = async (path: string, headers: Record<string, string>) => {
    const res = await call(`${META}${path}`, { headers });
    return [res.status, (JSON.parse(res.body) as { resource?: string }).resource];
  };
  return { call, refresh, post, document, probe };
};

describe('a 401 through an alias', () => {
  it.each(['/mcp/probe', '/mcp/probe/deep'])('names the alias, from the part: %s', async (path) => {
    const { post } = await start();
    expect(await post(path, THROUGH)).toEqual([401, ALIAS_BEARER]);
    expect(await post(path, { 'x-forwarded-host': 'OLD.example.com' })).toEqual([
      401,
      ALIAS_BEARER,
    ]);
  });

  it('names the alias, from the router: an unreadable token and one that auth refuses', async () => {
    const { post } = await start([ALIAS], 'public', 401);
    for (const authorization of ['Bearer', `Bearer ${PAT}`])
      expect(await post('/mcp/probe', { ...THROUGH, authorization })).toEqual([401, ALIAS_BEARER]);
  });

  it('a 403 stays as the part sent it', async () => {
    const { post } = await start();
    const authorization = `Bearer ${PAT}`;
    expect(await post('/mcp/probe', { ...THROUGH, authorization })).toEqual([403, SCOPE_BEARER]);
  });

  it('is named once in a header array too, and the other headers stay', async () => {
    const discovery = { current: () => ({}), servedBy: () => [] } as never;
    const app = express().use(aliasRoutes([ALIAS], discovery), (_req, res) => {
      const headers = ['Content-Type', 'text/plain', 'WWW-Authenticate', PART_BEARER, 'x-a', '1'];
      res.writeHead(401, headers).end();
    });
    const part = await startOn(app);
    const { headers } = await fetch(`${part.url}/mcp/probe`, { headers: THROUGH });
    await part.close();
    const names = ['content-type', 'www-authenticate', 'x-a', '0'];
    expect(names.map((name) => headers.get(name))).toEqual(['text/plain', ALIAS_BEARER, '1', null]);
  });

  it('another path of the host does not name it', async () => {
    const { post } = await start();
    expect(await post('/mcp/other', THROUGH)).toEqual([401, PART_BEARER]);
    const merged = `Bearer resource_metadata="${OWN}${META}/mcp"`;
    expect(await post('/mcp', THROUGH)).toEqual([401, merged]);
  });
});

describe('the resource document through an alias', () => {
  it('is the one of the part with the alias as the resource, open and not stored', async () => {
    const { call } = await start();
    const res = await call(`${META}/mcp`, { headers: THROUGH });
    const { 'access-control-allow-origin': cors, 'cache-control': cache } = res.headers;
    expect([res.status, cors, cache]).toEqual([200, '*', 'no-store']);
    expect(JSON.parse(res.body)).toEqual({ ...PART_DOCUMENT, resource: `${ORIGIN}/mcp` });
  });

  it('is a 404 for a part that is not public, never the merged document', async () => {
    const { document } = await start([ALIAS], 'internal');
    expect(await document('/mcp', THROUGH)).toEqual([404, undefined]);
  });

  it('is a 503 for a part that does not answer', async () => {
    const { document, probe, refresh } = await start();
    probe.custom = (_req, res) => (res.writeHead(500).end(), true);
    expect(await document('/mcp', THROUGH)).toEqual([503, undefined]);
    probe.custom = undefined;
    probe.doc = undefined;
    await refresh();
    await refresh();
    expect(await document('/mcp', THROUGH)).toEqual([503, undefined]);
  });
});

describe('a request that did not come through an alias', () => {
  const NOT = [
    {},
    { 'x-forwarded-host': 'evil.example.com' },
    { 'x-forwarded-host': 'old.example.com.evil.com' },
    { 'x-forwarded-host': 'old.example.com, evil.example.com' },
    { 'x-forwarded-host': '' },
  ] as Record<string, string>[];

  it.each([
    ['the key', [ALIAS]],
    ['no key', null],
  ])('is answered as before with %s', async (_name, aliases) => {
    const { post, document } = await start(aliases);
    for (const headers of NOT) {
      expect(await post('/mcp/probe', headers)).toEqual([401, PART_BEARER]);
      const refused = { ...headers, authorization: 'Bearer' };
      expect(await post('/mcp/probe', refused)).toEqual([401, PART_BEARER]);
      expect(await document('/mcp', headers)).toEqual([200, `${OWN}/mcp`]);
      expect(await document('/mcp/probe', headers)).toEqual([200, `${OWN}/mcp/probe`]);
    }
  });
});

describe('the aliases key', () => {
  const ROW = { id: 'probe', version: '1.0.0' };
  const BASE = { host: 'h', program: { version: '1.0.0' }, extensions: [ROW] };

  it.each([
    ['a row', [ALIAS], []],
    ['a target that is not installed', [{ ...ALIAS, to: '/mcp/gone' }], [/\[0\]\.to: .* no row/]],
    ['a target that is no mcp part', [{ ...ALIAS, to: '/api/probe' }], [/aliases\[0\]\.to/]],
    ['an http origin', [{ ...ALIAS, origin: 'http://a.io' }], [/aliases\[0\]\.origin/]],
    ['an origin with a path', [{ ...ALIAS, origin: `${ORIGIN}/x` }], [/aliases\[0\]\.origin/]],
    ['a path with a quote', [{ ...ALIAS, path: '/m"' }], [/aliases\[0\]\.path/]],
    ['one twice', [ALIAS, ALIAS], [/\[1\]\.path: .* twice/, /\[1\]\.to: .* twice/]],
  ])('%s', (_name, aliases, expected: RegExp[]) => {
    const { refusals } = checkInstallation({ ...BASE, aliases });
    expect(refusals).toHaveLength(expected.length);
    expected.forEach((pattern, i) => expect(refusals[i]).toMatch(pattern));
  });

  it('the start refuses the origin of this host', async () => {
    await expect(start([{ ...ALIAS, origin: OWN }])).rejects.toThrow('an origin is this host');
  });
});
