import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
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

const start = async (issuer = true) => {
  const core = await upstream(docOf('core', ['api', 'mcp']));
  const extensions = [{ id: 'core', expose: { api: 'public', mcp: 'public' } }];
  const upstreams = [{ id: 'core', address: core.address }];
  const env = { AGENTAGE_EXCHANGE_ALL: '1', ...(issuer && { AGENTAGE_ISSUER: ISSUER }) };
  const auth = exchangeAuth();
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), {
    fetcher: auth.fetcher,
  });
  return { core, auth, call: host.call };
};

const xt = (claims: object) => `aga_${jwtOf({ jti: `xt_${'d'.repeat(20)}`, ...claims })}`;
const PLAIN = xt({ scope: 'admin', via: 'session', azp: 'users' });
const basic = (token: string) => `Basic ${Buffer.from(`git:${token}`).toString('base64')}`;
const COOKIE = 'better-auth.session_token=s1.sig';

describe('a plain admin xt_ bearer passes the router unchanged', () => {
  it('on /api: the part gets the same token; auth is never asked; the cookie is dropped', async () => {
    const { core, auth, call } = await start();
    const headers = { authorization: `Bearer ${PLAIN}`, cookie: COOKIE };
    expect((await call('/api/core/admin/x', { headers })).status).toBe(200);
    const seen = core.seen[0]!.headers;
    expect([seen.authorization, seen.cookie, auth.calls.length]).toEqual([
      `Bearer ${PLAIN}`,
      undefined,
      0,
    ]);
  });

  it.each([
    ['the scope of another id', `Bearer ${xt({ scope: 'other:admin' })}`, '/api/core/x'],
    ['a scope list with admin', `Bearer ${xt({ scope: 'admin core:read' })}`, '/api/core/x'],
    ['a scope array', `Bearer ${xt({ scope: ['admin'] })}`, '/api/core/x'],
    ['no scope', `Bearer ${xt({})}`, '/api/core/x'],
    ['an actor token (via actor)', `Bearer ${xt({ scope: 'admin', via: 'actor' })}`, '/api/core/x'],
    [
      'an actor token (act claim)',
      `Bearer ${xt({ scope: 'admin', act: { sub: 'ext:x' } })}`,
      '/api/core/x',
    ],
    ['plain admin on /mcp', `Bearer ${PLAIN}`, '/mcp/core'],
    ['plain admin as a git password', basic(PLAIN), '/api/core/x'],
  ])('%s is still a 401, auth never asked', async (_name, authorization, path) => {
    const { core, auth, call } = await start();
    expect((await call(path, { headers: { authorization } })).status).toBe(401);
    expect([auth.calls.length, core.seen.length]).toEqual([0, 0]);
  });

  it('a host with no sign-in refuses it like any credential', async () => {
    const { core, call } = await start(false);
    const answer = await call('/api/core/x', { headers: { authorization: `Bearer ${PLAIN}` } });
    expect([answer.status, core.seen.length]).toEqual([401, 0]);
  });

  it('a cookie from a foreign page is still refused', async () => {
    const { core, auth, call } = await start();
    const headers = {
      cookie: COOKIE,
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    };
    expect((await call('/api/core/x', { headers })).status).toBe(403);
    expect([auth.calls.length, core.seen.length]).toEqual([0, 0]);
  });
});
