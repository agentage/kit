import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, fakeToken, type FakeAuth } from '../test-support/fake-auth.js';
import { actorClient } from './actor-client.js';
import { actorTokens } from './actor-tokens.js';

const KEY = 'cd'.repeat(32);
let auth: FakeAuth;
let clock: number;
const now = () => clock;
const client = () =>
  actorClient({ issuer: 'http://auth.test', ext: 'notes', key: KEY, fetch: auth.fetch, now });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (e: { code?: string; retryAfterS?: number }) => e.code
  );

beforeEach(() => {
  auth = fakeAuth('notes');
  auth.grants.set('u-a', ['notes:read', 'notes:write']);
  clock = 1_000_000;
});

describe('the actor client', () => {
  it('mints with the key header and the auth body; the life comes from the token', async () => {
    const minted = await client().mint('u-a', 'write', 'job-1');
    expect(minted.expiresAt).toBe(clock + 300_000);
    expect(auth.calls).toEqual([
      {
        route: 'actor-token',
        body: { extension: 'notes', user: 'u-a', access: 'write', run: 'job-1' },
        key: KEY,
      },
    ]);
  });

  it('maps each refusal by its code, never as "no grant" when auth is down', async () => {
    expect(await codeOf(client().mint('u-b', 'write', 'r'))).toBe('CONSENT_NEEDED');
    const cases: [number, string][] = [
      [403, 'FORBIDDEN'],
      [401, 'UNAVAILABLE'],
      [404, 'UNAVAILABLE'],
      [400, 'INVALID'],
      [503, 'UNAVAILABLE'],
      [500, 'UNAVAILABLE'],
    ];
    for (const [status, code] of cases) {
      auth.next.push(status);
      expect(await codeOf(client().mint('u-a', 'write', 'r'))).toBe(code);
    }
    auth.next.push(429);
    const limited = await client()
      .mint('u-a', 'write', 'r')
      .catch((e: unknown) => e);
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', retryAfterS: 42 });
  });

  it('tries once more on a network error only; two in a row are UNAVAILABLE', async () => {
    auth.next.push('network');
    await client().mint('u-a', 'read', 'r');
    expect(auth.calls).toHaveLength(2);
    auth.next.push('network', 'network');
    expect(await codeOf(client().mint('u-a', 'read', 'r'))).toBe('UNAVAILABLE');
    expect(auth.calls).toHaveLength(4);
  });

  it('never puts the key or the token in a message', async () => {
    auth.next.push(500);
    const err = (await client()
      .mint('u-a', 'write', 'r')
      .catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(KEY);
    const bad = fakeAuth('notes', () => fakeToken({ iat: 1, exp: 9999 }));
    bad.grants.set('u-a', ['notes:write']);
    const c = actorClient({ issuer: 'http://auth.test', ext: 'notes', key: KEY, fetch: bad.fetch });
    expect(await codeOf(c.mint('u-a', 'write', 'r'))).toBe('UNAVAILABLE');
  });

  it('checks a grant and mints nothing: granted scopes, or granted false', async () => {
    expect(await client().grant('u-a')).toEqual({
      granted: true,
      scopes: ['notes:read', 'notes:write'],
    });
    expect(await client().grant('u-b')).toEqual({ granted: false, scopes: [] });
    expect(auth.calls.map((c) => c.route)).toEqual(['actor-grant', 'actor-grant']);
  });
});

describe('the actor client, edge answers', () => {
  const answering =
    (res: () => Response | Promise<Response>): typeof fetch =>
    async () =>
      res();
  const with_ = (f: typeof fetch) =>
    actorClient({ issuer: 'http://auth.test', ext: 'notes', key: KEY, fetch: f, now });

  it('a bad user or run makes no call', async () => {
    expect(await codeOf(client().mint('', 'write', 'r'))).toBe('INVALID');
    expect(await codeOf(client().mint('u-a', 'write', 'a/b'))).toBe('INVALID');
    expect(await codeOf(client().mint('u\u0000b', 'write', 'r'))).toBe('INVALID');
    expect(await codeOf(client().grant('../u'))).toBe('INVALID');
    expect(auth.calls).toEqual([]);
  });

  it('a timeout is UNAVAILABLE and not tried again', async () => {
    let calls = 0;
    const slow: typeof fetch = (_u, init) => {
      calls++;
      return new Promise((_ok, no) =>
        init?.signal?.addEventListener('abort', () => no(init.signal?.reason))
      );
    };
    const c = actorClient({ issuer: 'http://a', ext: 'notes', key: KEY, fetch: slow, waitMs: 20 });
    expect(await codeOf(c.mint('u-a', 'read', 'r'))).toBe('UNAVAILABLE');
    expect(calls).toBe(1);
  });

  it('a 429 with no or a date Retry-After waits 60 s', async () => {
    for (const headers of [{}, { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }]) {
      const f = answering(() => Response.json({}, { status: 429, headers }));
      const err = await with_(f)
        .mint('u-a', 'read', 'r')
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'RATE_LIMITED', retryAfterS: 60 });
    }
  });

  it('odd bodies are typed errors: null, no aga_ token, bad scopes, a grant refusal', async () => {
    const json = (body: unknown, status: number) =>
      answering(() => Response.json(body, { status }));
    expect(await codeOf(with_(json(null, 500)).mint('u-a', 'read', 'r'))).toBe('UNAVAILABLE');
    const plain = { success: true, data: { token: 'x.y.z' } };
    expect(await codeOf(with_(json(plain, 201)).mint('u-a', 'read', 'r'))).toBe('UNAVAILABLE');
    expect(await codeOf(with_(json({ data: { scopes: [1] } }, 200)).grant('u-a'))).toBe(
      'UNAVAILABLE'
    );
    expect(await codeOf(with_(json({ data: {} }, 200)).grant('u-a'))).toBe('UNAVAILABLE');
    const forbidden = { error: { code: 'FORBIDDEN' } };
    expect(await codeOf(with_(json(forbidden, 403)).grant('u-a'))).toBe('FORBIDDEN');
    expect(await codeOf(with_(json({}, 503)).grant('u-a'))).toBe('UNAVAILABLE');
  });

  it('no message holds the token', async () => {
    const token = fakeToken({ iat: 1, exp: 9999 });
    const f = answering(() => Response.json({ data: { token } }, { status: 201 }));
    const err = (await with_(f)
      .mint('u-a', 'read', 'r')
      .catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(token.slice(4, 20));
  });
});

describe('the held actor tokens', () => {
  it('holds one token per user, access and run; renews at 120 s or less left', async () => {
    const tokens = actorTokens(client(), now);
    const first = await tokens.token('u-a', 'write', 'r');
    clock += 179_000;
    expect(await tokens.token('u-a', 'write', 'r')).toBe(first);
    expect(auth.calls).toHaveLength(1);
    clock += 1_000;
    await tokens.token('u-a', 'write', 'r');
    expect(auth.calls).toHaveLength(2);
    await tokens.token('u-a', 'write', 'other-run');
    expect(auth.calls).toHaveLength(3);
  });

  it('a held write token serves a read; a read token never serves a write', async () => {
    const tokens = actorTokens(client(), now);
    await tokens.token('u-a', 'write', 'r');
    await tokens.token('u-a', 'read', 'r');
    expect(auth.calls).toHaveLength(1);
    const other = actorTokens(client(), now);
    await other.token('u-a', 'read', 'r');
    await other.token('u-a', 'write', 'r');
    expect(auth.calls.slice(1).map((c) => c.body['access'])).toEqual(['read', 'write']);
  });

  it('concurrent callers share one mint; users never share a token', async () => {
    const tokens = actorTokens(client(), now);
    const [a1, a2, b] = await Promise.all([
      tokens.token('u-a', 'write', 'r'),
      tokens.token('u-a', 'write', 'r'),
      (auth.grants.set('u-b', ['notes:write']), tokens.token('u-b', 'write', 'r')),
    ]);
    expect(a1).toBe(a2);
    expect(b).not.toBe(a1);
    expect(auth.calls.map((c) => c.body['user'])).toEqual(['u-a', 'u-b']);
  });

  it('a refused mint is held by no one: a revoke shows at the next renewal', async () => {
    const tokens = actorTokens(client(), now);
    await tokens.token('u-a', 'write', 'r');
    auth.grants.delete('u-a');
    expect(await tokens.token('u-a', 'write', 'r')).toBeTruthy();
    clock += 181_000;
    expect(await codeOf(tokens.token('u-a', 'write', 'r'))).toBe('CONSENT_NEEDED');
    expect(await codeOf(tokens.token('u-a', 'write', 'r'))).toBe('CONSENT_NEEDED');
    auth.grants.set('u-a', ['notes:write']);
    expect(await tokens.token('u-a', 'write', 'r')).toBeTruthy();
  });

  it('a token shorter than the margin is used until half its life', async () => {
    const short = fakeAuth('notes', (sub, scope) => {
      const iat = Math.floor(Date.now() / 1000);
      return fakeToken({ sub, scope, iat, exp: iat + 60 });
    });
    short.grants.set('u-a', ['notes:write']);
    const c = actorClient({ issuer: 'http://a', ext: 'notes', key: KEY, fetch: short.fetch, now });
    const tokens = actorTokens(c, now);
    await tokens.token('u-a', 'write', 'r');
    clock += 29_000;
    await tokens.token('u-a', 'write', 'r');
    expect(short.calls).toHaveLength(1);
    clock += 1_000;
    await tokens.token('u-a', 'write', 'r');
    expect(short.calls).toHaveLength(2);
  });

  it('a write token still in flight does not serve a read', async () => {
    const tokens = actorTokens(client(), now);
    await Promise.all([tokens.token('u-a', 'write', 'r'), tokens.token('u-a', 'read', 'r')]);
    expect(auth.calls.map((c) => c.body['access'])).toEqual(['write', 'read']);
  });
});
