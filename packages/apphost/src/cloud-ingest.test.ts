import { afterEach, describe, expect, it } from 'vitest';
import { serviceTokenOf } from './cloud-ingest.js';
import { CloudInstallationSchema } from './cloud-installation.js';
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

const start = async (serviceIngest?: string[]) => {
  const logs = await upstream(docOf('logs'));
  const other = await upstream(docOf('other'));
  const expose = { api: 'public' };
  const extensions = [
    { id: 'logs', expose, ...(serviceIngest && { serviceIngest }) },
    { id: 'other', expose },
  ];
  const upstreams = [
    { id: 'logs', address: logs.address },
    { id: 'other', address: other.address },
  ];
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' };
  const auth = exchangeAuth((input) => (input.includes(SERVICE) ? 403 : 201));
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), {
    fetcher: auth.fetcher,
  });
  return { logs, other, auth, call: host.call };
};

const jti = `tok_${'a'.repeat(20)}`;
const SERVICE = `aga_${jwtOf({ sub: 'svc_shipper', jti, scope: 'logs:write' })}`;
const XT_SERVICE = `aga_${jwtOf({ sub: 'svc_shipper', jti: `xt_${'c'.repeat(20)}` })}`;
const USER = `aga_${jwtOf({ sub: 'user_1', jti, scope: 'logs:write' })}`;
const post = (token: string) => ({ method: 'POST', headers: { authorization: `Bearer ${token}` } });

describe('serviceIngest: a service token on a named POST path skips the exchange', () => {
  it('passes as sent; auth is not asked', async () => {
    const { logs, auth, call } = await start(['/events']);
    const cookie = 'better-auth.session_token=s1; _ga=1';
    const answer = await call('/api/logs/events', {
      ...post(SERVICE),
      headers: { ...post(SERVICE).headers, cookie },
    });
    const { headers } = logs.seen[0]!;
    expect([answer.status, auth.calls.length]).toEqual([200, 0]);
    expect([headers.authorization, headers.cookie]).toEqual([`Bearer ${SERVICE}`, undefined]);
  });

  it.each([
    ['another route of the row', '/api/logs/stats', 'POST', SERVICE, 403, 1],
    ['another method', '/api/logs/events', 'GET', SERVICE, 403, 1],
    ['a user token', '/api/logs/events', 'POST', USER, 200, 1],
    ['an exchange token of another id', '/api/logs/events', 'POST', xtOf('other', 1), 401, 0],
    ['an xt_ token with a service subject', '/api/logs/events', 'POST', XT_SERVICE, 401, 0],
  ])('%s still gets the exchange', async (_name, path, method, token, status, asked) => {
    const { logs, auth, call } = await start(['/events']);
    const answer = await call(path, { ...post(token), method });
    expect([answer.status, auth.calls.length]).toEqual([status, asked]);
    expect(logs.seen.map((s) => s.headers.authorization)).not.toContain(`Bearer ${token}`);
  });

  it('a row with no serviceIngest keeps the exchange: a service token is a 403', async () => {
    const { logs, auth, call } = await start();
    const answer = await call('/api/logs/events', post(SERVICE));
    expect([answer.status, auth.calls.length, logs.seen.length]).toEqual([403, 1, 0]);
  });

  it('the same path of a row without the key is not exempt', async () => {
    const { logs, other, call } = await start(['/events']);
    const answer = await call('/api/other/events', post(SERVICE));
    expect([answer.status, other.seen.length, logs.seen.length]).toEqual([403, 0, 0]);
  });
});

describe('a row id that names an Object.prototype key', () => {
  it('has no service ingest and does not throw', () => {
    const req = { method: 'POST', path: '/api/constructor/events', headers: {} };
    expect(serviceTokenOf(req, 'constructor', {})).toBeUndefined();
  });
});

describe('serviceIngest in installation.json', () => {
  const row = (serviceIngest: unknown) => ({
    host: 'core',
    program: { version: '0.8.4' },
    extensions: [{ id: 'logs', version: '1.0.0', serviceIngest }],
  });
  it.each([[['/events']], [undefined]])('accepts %j', (value) => {
    expect(CloudInstallationSchema.safeParse(row(value)).success).toBe(true);
  });
  it.each([
    ['/events'],
    ['events'],
    [['events']],
    [['/a b']],
    [['/a/../b']],
    [[1]],
    [['/a', '/b', '/c', '/d', '/e']],
  ])('refuses %j', (value) => {
    expect(CloudInstallationSchema.safeParse(row(value)).success).toBe(false);
  });
});
