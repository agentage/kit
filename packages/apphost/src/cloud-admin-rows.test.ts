import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Access } from './auth-answer.js';
import { type Exchange } from './auth-exchange.js';
import { claimsOf } from './cloud-ingest.js';
import { checkInstallation } from './cloud-rules.js';
import { createSwap } from './cloud-swap.js';
import { fakeAuth, SESSION } from './test-support/cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { ISSUER, jwtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const ACCESS = { role: 'admin', else: 'https://platform.next.agentage.io/' };
const PAGE = { cookie: SESSION, origin: OWN, 'sec-fetch-site': 'same-origin' };
const EXCHANGE = '/account/extension-token';
type Body = { extension: string; access?: string; wide?: boolean };

const keyFile = async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'admin-rows-')), 'key');
  await writeFile(file, 'cd'.repeat(32));
  return file;
};

// auth with the admin role; the exchange mints `admin` on a wide body unless `ignoreWide` (today's auth).
const authOf = (status = 201, ignoreWide = false, alwaysPlain = false) => {
  const auth = fakeAuth();
  auth.user = { ...auth.user!, role: 'admin' };
  const bodies: Body[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    if (!String(input).endsWith(EXCHANGE)) return auth.fetcher(input, init);
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const plain = alwaysPlain || (body.wide && !ignoreWide);
    const scope = plain ? 'admin' : `${body.extension}:${body.access}`;
    const token = `aga_${jwtOf({ jti: `xt_${bodies.length}`, scope })}`;
    const expiresAt = new Date(Date.now() + 300_000).toISOString();
    return Response.json({ data: { token, user: { id: 'u1' }, expiresAt } }, { status });
  };
  return { bodies, fetcher };
};

const start = async (auth: ReturnType<typeof authOf>) => {
  const users = await upstream(docOf('users', ['api']));
  const other = await upstream(docOf('other', ['api']));
  const expose = { api: 'public' };
  const rows = {
    extensions: [
      { id: 'users', expose, admin: true },
      { id: 'other', expose },
    ],
    upstreams: [
      { id: 'users', address: users.address },
      { id: 'other', address: other.address },
    ],
    access: ACCESS,
  };
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' };
  const key = { AGENTAGE_ROUTER_KEY_FILE: await keyFile() };
  host = await startCloud(await cloudEnv(rows, { ...env, ...key }), { fetcher: auth.fetcher });
  return { users, other, call: host.call };
};

const scopeSeen = (seen: { headers: { authorization?: string } }[]) =>
  seen.map((s) => claimsOf(s.headers.authorization?.replace(/^Bearer /, '') ?? '').scope);

describe('a row with admin: true: a cookie session gets the plain admin token', () => {
  it('the flagged row asks wide and gets admin; the other row keeps {id}:admin', async () => {
    const auth = authOf();
    const { users, other, call } = await start(auth);
    expect((await call('/api/users/x', { headers: PAGE })).status).toBe(200);
    expect((await call('/api/other/x', { headers: PAGE })).status).toBe(200);
    expect(auth.bodies).toEqual([
      { extension: 'users', access: 'admin', wide: true },
      { extension: 'other', access: 'admin' },
    ]);
    expect([scopeSeen(users.seen), scopeSeen(other.seen)]).toEqual([['admin'], ['other:admin']]);
  });

  it('the cache keys on the flag: the wide token never reaches the other row', async () => {
    const auth = authOf();
    const { users, other, call } = await start(auth);
    for (const path of ['/api/users/a', '/api/other/a', '/api/users/b', '/api/other/b'])
      await call(path, { headers: PAGE });
    expect(auth.bodies).toHaveLength(2);
    expect(scopeSeen(other.seen)).toEqual(['other:admin', 'other:admin']);
    expect(scopeSeen(users.seen)).toEqual(['admin', 'admin']);
  });

  it('auth refuses the wide ask: 403, no write token, nothing upstream', async () => {
    const auth = authOf(403);
    const { users, call } = await start(auth);
    expect((await call('/api/users/x', { headers: PAGE })).status).toBe(403);
    expect([auth.bodies.length, users.seen.length]).toEqual([1, 0]);
  });

  it('an auth that ignores wide ({id}:admin): 403, kept, never passed on', async () => {
    const auth = authOf(201, true);
    const { users, call } = await start(auth);
    expect((await call('/api/users/x', { headers: PAGE })).status).toBe(403);
    expect((await call('/api/users/y', { headers: PAGE })).status).toBe(403);
    expect([auth.bodies.length, users.seen.length]).toEqual([1, 0]);
  });

  it('a plain admin answer to an ask without wide is refused on the other row', async () => {
    const auth = authOf(201, false, true);
    const { other, call } = await start(auth);
    expect((await call('/api/other/x', { headers: PAGE })).status).toBe(403);
    expect(other.seen).toEqual([]);
  });
});

describe('createSwap: only a cookie on a flagged row asks wide', () => {
  const levelsAsked = async (authorization?: string) => {
    const asked: (Access | Access[])[] = [];
    const exchange = {
      outcome: async (_c: unknown, _id: string, access: Access | Access[]) => {
        asked.push(access);
        return false as const;
      },
    } as unknown as Exchange;
    const swap = createSwap(exchange, OWN, true, {}, new Set(['users']));
    const headers = authorization ? { authorization } : PAGE;
    const req = { method: 'GET', path: '/api/users/x', headers };
    await swap(req, { id: 'users', part: 'api' }).catch(() => undefined);
    return asked;
  };

  it.each([
    ['a cookie', undefined, ['wide']],
    ['a PAT', `Bearer aga_${jwtOf({ jti: 'pat_1', scope: 'users:admin' })}`, ['held']],
    ['a session JWT', `Bearer ${jwtOf({ sub: 'u1' })}`, ['admin', 'held']],
    ['an OAuth bearer', 'Bearer opaque-token', ['held']],
  ])('%s', async (_name, authorization, levels) => {
    expect(await levelsAsked(authorization)).toEqual([levels]);
  });
});

describe('admin: true in installation.json', () => {
  const doc = (access?: object) => ({
    host: 'admin',
    program: { version: '0.1.0' },
    ...(access && { access }),
    extensions: [{ id: 'users', version: '1.0.0', admin: true }],
  });

  it('is refused on a host without access.role admin', () => {
    expect(checkInstallation(doc()).refusals).toEqual([
      'installation.json extensions[0].admin: needs access.role admin on this host',
    ]);
  });

  it('is taken on a host of access.role admin; only true is a value', () => {
    expect(checkInstallation(doc(ACCESS)).refusals).toEqual([]);
    const off = { ...doc(ACCESS), extensions: [{ id: 'users', version: '1.0.0', admin: false }] };
    expect(checkInstallation(off).refusals).toHaveLength(1);
  });

  it('the start refuses a flagged row without exchange-all and the router key', async () => {
    const rows = {
      extensions: [{ id: 'users', admin: true }],
      upstreams: [{ id: 'users', address: 'http://127.0.0.1:9' }],
      access: ACCESS,
    };
    const all = { AGENTAGE_EXCHANGE_ALL: '1' };
    const key = { AGENTAGE_ROUTER_KEY_FILE: await keyFile() };
    for (const extra of [{}, all, key] as Record<string, string>[]) {
      const env = await cloudEnv(rows, { AGENTAGE_ISSUER: ISSUER, ...extra });
      await expect(startCloud(env)).rejects.toThrow(/admin: true needs AGENTAGE_EXCHANGE_ALL=1/);
    }
  });
});
