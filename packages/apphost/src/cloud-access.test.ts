import { afterEach, describe, expect, it } from 'vitest';
import { checkInstallation } from './cloud-rules.js';
import {
  type FakeAuth,
  fakeAuth,
  identityReadsOf,
  SESSION,
  USER,
} from './test-support/cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  startCloud,
  startWithShell,
  type Started,
  upstream,
  type Upstream,
} from './test-support/cloud-start.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const ISSUER = { AGENTAGE_ISSUER: 'https://auth.next.agentage.io' };
const ELSE = 'https://platform.next.agentage.io/';
const ACCESS = { role: 'admin', else: ELSE };
const PAGE = { cookie: SESSION, origin: OWN, 'sec-fetch-site': 'same-origin' };
const HTML = { ...PAGE, accept: 'text/html' };
const JSON_ASKED = { ...PAGE, accept: 'application/json' };
const codeOf = (body: string) => (JSON.parse(body) as { error?: { code?: string } }).error?.code;

interface Setup {
  host: Started;
  auth: FakeAuth;
  echo: Upstream;
}

// A shell host with one public api row; role undefined: the user has no role.
const start = async (access: typeof ACCESS | undefined, role?: string): Promise<Setup> => {
  const echo = await upstream(docOf('echo', ['api']));
  const auth = fakeAuth();
  auth.user = { ...USER, ...(role && { role }) };
  const rows = {
    extensions: [{ id: 'echo', expose: { api: 'public' } }],
    upstreams: [{ id: 'echo', address: echo.address }],
    ...(access && { access }),
  };
  host = await startWithShell(rows, ISSUER, { fetcher: auth.fetcher });
  return { host, auth, echo };
};

const statusOf = async (s: Started, path: string, headers: Record<string, string> = PAGE) =>
  (await s.call(path, { headers })).status;

describe('an access key: only the role gets the host', () => {
  it('signed out: the shell page, the session with signIn, /health', async () => {
    const { host: s } = await start(ACCESS);
    expect((await s.call('/', { headers: { accept: 'text/html' } })).status).toBe(200);
    const session = JSON.parse((await s.call('/shell/session')).body) as Record<string, unknown>;
    expect(session).toMatchObject({ user: null, signOut: null });
    expect(session['signIn']).toMatch(/\/sign-in\?next=/);
    expect((await s.call('/health')).status).toBe(200);
  });

  it('another role: a page goes to else, every other route is the 403 envelope', async () => {
    const { host: s, auth, echo } = await start(ACCESS, 'user');
    const page = await s.call('/', { headers: HTML });
    const head = await s.call('/', { method: 'HEAD', headers: HTML });
    expect([page.status, page.headers.location, head.status]).toEqual([302, ELSE, 302]);
    for (const path of ['/shell/session', '/api/echo/x', '/shell/events']) {
      const answer = await s.call(path, { headers: JSON_ASKED });
      expect([path, answer.status, codeOf(answer.body)]).toEqual([path, 403, 'FORBIDDEN']);
    }
    expect(await statusOf(s, '/shell/session', HTML)).toBe(403);
    expect(echo.seen).toEqual([]);
    expect(identityReadsOf(auth)).toHaveLength(1);
  });

  it('no role on the session is not the role', async () => {
    const { host: s } = await start(ACCESS);
    expect(await statusOf(s, '/shell/session')).toBe(403);
  });

  it('a bearer (PAT or desktop) is refused: it carries no role', async () => {
    const { host: s, echo } = await start(ACCESS, 'admin');
    for (const token of ['aga_0123456789abcdef0123', 'desktop-token']) {
      const headers = { authorization: `Bearer ${token}` };
      expect(await statusOf(s, '/api/echo/x', headers)).toBe(403);
    }
    expect(echo.seen).toEqual([]);
  });

  it('a bearer or Basic on a page request is the 403, never the redirect', async () => {
    const { host: s } = await start(ACCESS, 'user');
    for (const authorization of ['Bearer aga_0123456789abcdef0123', 'Basic dTpw']) {
      const answer = await s.call('/', { headers: { accept: 'text/html', authorization } });
      expect([answer.status, answer.headers.location]).toEqual([403, undefined]);
    }
  });

  it('sign-out stays open to an account of another role', async () => {
    const { host: s } = await start(ACCESS, 'user');
    const answer = await s.call('/shell/sign-out', { method: 'POST', headers: PAGE });
    expect(answer.status).not.toBe(403);
    expect(answer.status).not.toBe(302);
  });

  it('the role: as today, and the session names the role of the user', async () => {
    const { host: s, echo } = await start(ACCESS, 'admin');
    expect(await statusOf(s, '/', HTML)).toBe(200);
    const session = JSON.parse((await s.call('/shell/session', { headers: PAGE })).body);
    expect(Object.keys(session).sort()).toEqual(['host', 'signIn', 'signOut', 'user']);
    expect(session).toMatchObject({ user: USER, signOut: '/shell/sign-out' });
    expect(session.user).toEqual({ ...USER, role: 'admin' });
    expect(await statusOf(s, '/api/echo/x')).toBe(200);
    expect(echo.seen).toHaveLength(1);
  });

  it('auth down or failing: 503, never the page', async () => {
    const { host: s, auth } = await start(ACCESS, 'admin');
    auth.down = true;
    const down = await s.call('/', { headers: HTML });
    expect([down.status, codeOf(down.body)]).toEqual([503, 'UNAVAILABLE']);
    auth.down = false;
    auth.identity = 500;
    expect(await statusOf(s, '/', HTML)).toBe(503);
  });
});

describe('a host with no access key', () => {
  it('serves any signed-in account as before', async () => {
    const { host: s } = await start(undefined, 'user');
    expect(await statusOf(s, '/', HTML)).toBe(200);
    expect(JSON.parse((await s.call('/shell/session', { headers: PAGE })).body)).toMatchObject({
      user: USER,
    });
    expect(await statusOf(s, '/api/echo/x')).toBe(200);
  });
});

describe('a bad access key refuses the start and --check', () => {
  const BAD = [
    { role: 'user', else: ELSE },
    { role: 'admin', else: 'http://platform.next.agentage.io/' },
    { role: 'admin', else: '/platform' },
    { role: 'admin', else: ELSE, extra: 1 },
    { role: 'admin' },
  ];

  it.each(BAD)('%j', async (access) => {
    const doc = { host: 'h', program: { version: '1.0.0' }, extensions: [], access };
    expect(checkInstallation(doc).refusals.join()).toMatch(/^installation.json access/);
    const env = await cloudEnv({ extensions: [], upstreams: [], access }, ISSUER);
    await expect(startCloud(env)).rejects.toThrow(/access/);
  });

  it('an access key with no sign-in service refuses the start', async () => {
    const env = await cloudEnv({ extensions: [], upstreams: [], access: ACCESS }, {});
    await expect(startCloud(env)).rejects.toThrow(/access needs a sign-in service/);
  });

  it('an else on this host is a redirect loop', async () => {
    const access = { role: 'admin', else: `${OWN}/` };
    const env = await cloudEnv({ extensions: [], upstreams: [], access }, ISSUER);
    await expect(startCloud(env)).rejects.toThrow(/redirect loop/);
  });
});
