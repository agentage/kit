import { afterEach, describe, expect, it } from 'vitest';
import { createCloudSession } from './cloud-session.js';
import {
  exchangesOf,
  fakeAuth,
  identityReadsOf,
  SESSION,
  USER,
} from './test-support/cloud-host.js';
import {
  closeUpstreams,
  OWN,
  SHELL_KEY,
  openFeed,
  startWithShell,
  type Started,
} from './test-support/cloud-start.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const ISSUER = 'https://auth.next.agentage.io';
const NO_ROWS = { extensions: [], upstreams: [] };
const PAGE = { cookie: SESSION, origin: OWN, 'sec-fetch-site': 'same-origin' };

const start = async (auth = fakeAuth()) => {
  host = await startWithShell(
    NO_ROWS,
    { AGENTAGE_ISSUER: ISSUER },
    {
      fetcher: auth.fetcher,
    }
  );
  return { auth, call: host.call };
};

describe('the cloud session routes (L7 wired)', () => {
  it('GET /shell/session: answer(req), no-store, no CORS header; an identity read, no exchange', async () => {
    const { auth, call } = await start();
    const res = await call('/shell/session', { headers: PAGE });
    expect(JSON.parse(res.body)).toEqual({
      host: { kind: 'cloud' },
      signIn: null,
      signOut: '/shell/sign-out',
      user: USER,
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
    expect(exchangesOf(auth)).toEqual([]);
    expect(identityReadsOf(auth).map((c) => c.url)).toEqual(['/api/auth/get-session']);
  });

  it('names shell.preferences to a signed-in user only', async () => {
    const preferences = '/api/platform/preferences';
    const rows = { ...NO_ROWS, remotes: ['platform'], shell: { ...SHELL_KEY, preferences } };
    const { fetcher } = fakeAuth();
    host = await startWithShell(rows, { AGENTAGE_ISSUER: ISSUER }, { fetcher });
    const signedIn = await host.call('/shell/session', { headers: PAGE });
    expect(JSON.parse(signedIn.body)).toMatchObject({ user: USER, preferences });
    const signedOut = JSON.parse((await host.call('/shell/session')).body) as object;
    expect(Object.keys(signedOut).sort()).toEqual(['host', 'signIn', 'signOut', 'user']);
  });

  it.each([
    ['an admin', 'admin', ['site', 'other'], ['site', 'other']],
    ['another role', 'user', ['site', 'other'], undefined],
    ['no role', undefined, ['site', 'other'], undefined],
    ['signed out', null, ['site', 'other'], undefined],
    ['an admin with no key', 'admin', undefined, undefined],
  ])('names shell.hosts to an admin only: %s', async (_, role, hosts, sent) => {
    const auth = fakeAuth();
    auth.user = { ...USER, ...(role && { role }) };
    const rows = { ...NO_ROWS, shell: { ...SHELL_KEY, ...(hosts && { hosts }) } };
    host = await startWithShell(rows, { AGENTAGE_ISSUER: ISSUER }, { fetcher: auth.fetcher });
    const res = await host.call('/shell/session', { headers: role === null ? {} : PAGE });
    const body = JSON.parse(res.body) as { hosts?: string[]; user: unknown };
    expect([body.user === null, body.hosts]).toEqual([role === null, sent]);
    expect('hosts' in body).toBe(sent !== undefined);
  });

  it('links shell.providers for a signed-out visitor only, in the order of the key', async () => {
    const providers = ['google', 'github'];
    const rows = { ...NO_ROWS, shell: { ...SHELL_KEY, providers } };
    const { fetcher } = fakeAuth();
    host = await startWithShell(rows, { AGENTAGE_ISSUER: ISSUER }, { fetcher });
    const signedOut = JSON.parse((await host.call('/shell/session')).body) as object;
    const back = encodeURIComponent(`${OWN}/`);
    expect(signedOut).toMatchObject({
      user: null,
      providers: providers.map((id) => ({
        id,
        href: `${ISSUER}/sign-in/social?provider=${id}&redirect=${back}`,
      })),
    });
    const signedIn = await host.call('/shell/session', { headers: PAGE });
    expect(JSON.parse(signedIn.body)).not.toHaveProperty('providers');
  });

  it('sends no providers with no issuer', async () => {
    const rows = { ...NO_ROWS, shell: { ...SHELL_KEY, providers: ['github'] } };
    host = await startWithShell(rows, {});
    const body = JSON.parse((await host.call('/shell/session')).body) as object;
    expect(body).toEqual({ host: { kind: 'cloud' }, signIn: null, signOut: null, user: null });
  });

  it('a host id auth does not know as an extension (400 at the exchange) still signs in', async () => {
    const { call } = await start(fakeAuth(() => 400));
    const body = JSON.parse((await call('/shell/session', { headers: PAGE })).body) as {
      user: unknown;
    };
    expect(body.user).toEqual(USER);
  });

  it('POST /shell/sign-out ends the auth session and sends its clears', async () => {
    const { auth, call } = await start();
    const res = await call('/shell/sign-out', { method: 'POST', headers: PAGE });
    expect([res.status, auth.calls.at(-1)?.url]).toEqual([200, '/api/auth/sign-out']);
    expect(res.headers['set-cookie']).toHaveLength(2);
  });

  it("two users: A's sign-in and sign-out send nothing to B's open feed", async () => {
    const { call } = await start();
    const feed = await openFeed(host!.port);
    await call('/shell/session', { headers: PAGE });
    await call('/shell/sign-out', { method: 'POST', headers: PAGE });
    await host!.refresh();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(feed.chunks.join('')).toMatch(/^retry: 1000\nid: [0-9a-f]{12}\n\n$/);
    feed.close();
  });
});

describe('HEAD /shell/events', () => {
  it('sends the headers and ends: no stream stays open', async () => {
    const { call } = await start();
    const res = await call('/shell/events', { method: 'HEAD' });
    expect([res.status, res.headers['content-type'], res.body]).toEqual([
      200,
      'text/event-stream',
      '',
    ]);
  });
});

describe('the fixes of the review of #164', () => {
  it('own is an origin: AGENTAGE_URL with a trailing slash does not refuse a same-origin page', async () => {
    const auth = fakeAuth();
    const session = createCloudSession({
      issuer: ISSUER,
      own: `${OWN}/`,
      fetcher: auth.fetcher,
    });
    const headers = await session.headersFor({ headers: PAGE }, 'echo');
    expect(headers.authorization).toBe('Bearer aga_echo.p.s');
  });

  it.each(['http://auth.next.agentage.io', 'https://auth.next.agentage.io/x', 'httpx'])(
    'issuer %s is no https origin: no sign-in, auth never asked',
    async (issuer) => {
      const auth = fakeAuth();
      const session = createCloudSession({ issuer, own: OWN, fetcher: auth.fetcher });
      expect(await session.answer({ headers: PAGE })).toMatchObject({ signIn: null, user: null });
      expect(auth.calls).toEqual([]);
    }
  );

  it('the dev issuer over http signs in only in a local run', async () => {
    const auth = fakeAuth();
    auth.user = null;
    const issuer = 'http://issuer:3000';
    const local = createCloudSession({
      issuer,
      local: true,
      own: OWN,
      fetcher: auth.fetcher,
    });
    const answer = await local.answer({ headers: PAGE });
    expect(answer.signIn).toBe(`${issuer}/sign-in?next=${encodeURIComponent(`${OWN}/`)}`);
  });
});
