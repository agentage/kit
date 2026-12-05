import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { askAuth } from './auth-answer.js';
import { addressOf, tokenCookie } from './cloud-credentials.js';
import { createBudget } from './exchange-budget.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const start = async (flag: string, status?: (input: string) => number, fetcher?: typeof fetch) => {
  const cloud = await upstream(docOf('cloud'));
  const extensions = [{ id: 'cloud', expose: { api: 'public', mcp: 'public' } }];
  const upstreams = [{ id: 'cloud', address: cloud.address }];
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: flag };
  const auth = exchangeAuth(status);
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), {
    fetcher: fetcher ?? auth.fetcher,
  });
  return { cloud, auth, call: host.call };
};

const plain = async () =>
  Response.json(
    {
      data: {
        token: 'plain',
        user: { id: 'u' },
        expiresAt: new Date(Date.now() + 3e5).toISOString(),
      },
    },
    { status: 201 }
  );

describe('the token in the answer of auth', () => {
  it.each(['0', '1'])(
    'a token that is not aga_ and a JWT is a 503, nothing goes on (flag %s)',
    async (flag) => {
      const { cloud, call } = await start(flag, undefined, plain);
      const r = await call('/api/cloud/x', {
        headers: { cookie: 'better-auth.session_token=s1.sig' },
      });
      expect(r.status).toBe(503);
      expect(cloud.seen).toHaveLength(0);
    }
  );
});

describe('a redirect from auth', () => {
  it('is an error: no credential leaves for the other host, no token comes back', async () => {
    const seen: string[] = [];
    const other: Server = createServer((req, res) => {
      seen.push(req.url ?? '');
      res.writeHead(201).end();
    }).listen(0);
    await new Promise((resolve) => other.on('listening', resolve));
    const port = (other.address() as { port: number }).port;
    const auth = createServer((_req, res) =>
      res.writeHead(307, { location: `http://127.0.0.1:${port}/x` }).end()
    ).listen(0);
    await new Promise((resolve) => auth.on('listening', resolve));
    const issuer = `http://127.0.0.1:${(auth.address() as { port: number }).port}`;
    const ask = askAuth(
      { issuer, fetcher: fetch, timeoutMs: 3000 },
      { authorization: 'Bearer s' },
      'cloud',
      'held'
    );
    await expect(ask).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(seen).toEqual([]);
    other.close();
    auth.close();
  });
});

describe('the address and the cookie of a client', () => {
  const at = (ip: string) => addressOf({ headers: { 'x-forwarded-for': ip } });
  it('an IPv6 client is its /64; IPv4 and a mapped IPv4 stay one address', () => {
    expect(at('2001:db8:1:2::1')).toBe(at('2001:DB8:1:2:ffff:0:0:9'));
    expect(at('2001:db8:1:2::1')).not.toBe(at('2001:db8:1:3::1'));
    expect([at('10.0.0.1'), at('::ffff:10.0.0.1')]).toEqual(['10.0.0.1', '10.0.0.1']);
  });
  it('only one session token cookie is read, the __Secure- name first; look-alikes never pass', () => {
    const header =
      'a=1; better-auth.session_token=plain; __Secure-better-auth.session_token=sec; better-auth.session_data=d; xbetter-auth.session_token=x';
    expect(tokenCookie(header)).toBe('__Secure-better-auth.session_token=sec');
    expect(tokenCookie('better-auth.session_data=d; _ga=1')).toBe('');
  });
  it('a unique planted twin cookie cannot make a new key: auth gets one cookie', async () => {
    const { auth, call } = await start('1', (input) => (input.includes('twin') ? 401 : 201));
    const good = 'better-auth.session_token=good.sig';
    await call('/api/cloud/x', { headers: { cookie: good } });
    for (let n = 0; n < 3; n++)
      await call('/api/cloud/x', {
        headers: { cookie: `${good}; better-auth.session_data=d${n}` },
      });
    expect(auth.calls.map((c) => c.cookie)).toEqual([good]);
    for (let n = 0; n < 8; n++)
      await call('/api/cloud/x', {
        headers: { cookie: `${good}; __Secure-better-auth.session_token=twin${n}` },
      });
    expect(auth.calls).toHaveLength(1 + 6);
  });
});

describe('the budget of refused exchanges', () => {
  it('after 5 refusals a minute an address gets a 429 with Retry-After, no call to auth; a cached credential still works', async () => {
    const { auth, call } = await start('1', (input) => (input.includes('bad') ? 401 : 201));
    const valid = { authorization: 'Bearer valid.one.two' };
    expect((await call('/mcp/cloud', { headers: valid })).status).toBe(200);
    const codes: number[] = [];
    for (let n = 0; n < 8; n++) {
      const r = await call('/mcp/cloud', { headers: { authorization: `Bearer bad${n}` } });
      codes.push(r.status);
      if (r.status === 429) expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    }
    expect(codes).toEqual([401, 401, 401, 401, 401, 401, 429, 429]);
    expect(auth.calls).toHaveLength(7);
    expect((await call('/mcp/cloud', { headers: valid })).status).toBe(200);
    expect(auth.calls).toHaveLength(7);
  });
});

describe('the soft ceiling of the host', () => {
  it('above 80 percent an address with a refusal waits first; at 100 percent every miss waits', () => {
    let clock = 0;
    const budget = createBudget(10, () => clock);
    for (let n = 0; n < 7; n++) budget.asked('c', 'h');
    budget.asked('a', 'x')('refused');
    expect([budget.wait('a', 'y'), budget.wait('b', 'y')]).toEqual([0, 0]);
    budget.asked('c', 'h');
    expect([budget.wait('a', 'y') >= 0, budget.wait('b', 'y')]).toEqual([true, 0]);
    budget.asked('c', 'h');
    budget.asked('c', 'h');
    expect(budget.wait('b', 'y')).toBeGreaterThan(0);
    clock = 900_001;
    expect(budget.wait('b', 'y')).toBe(0);
  });
});
