import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGithubApp, GithubApiError } from './app.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

const harness = (answer: (seen: Seen) => Response, start = 1_000_000_000_000) => {
  const seen: Seen[] = [];
  const clock = { at: start };
  const fake = (async (url: URL, init: RequestInit) => {
    const call = {
      url: String(url),
      method: String(init.method),
      headers: init.headers as never,
    } as Seen;
    call.body = init.body as string | undefined;
    seen.push(call);
    return answer(call);
  }) as unknown as typeof fetch;
  const app = createGithubApp({ appId: '42', privateKey, fetch: fake, now: () => clock.at });
  return { app, seen, clock };
};

const tokenAnswer = (clock: { at: number }, token = 'ghs_secret_token', life = 3_600_000) =>
  Response.json({ token, expires_at: new Date(clock.at + life).toISOString() }, { status: 201 });

const part = (s: string) =>
  JSON.parse(Buffer.from(s, 'base64url').toString()) as Record<string, unknown>;

describe('createGithubApp', () => {
  it('signs an RS256 JWT: 60 s in the past, 9 minutes of life, the App id', () => {
    const { app, clock } = harness(() => new Response('{}'));
    const [head = '', claims = '', sig = ''] = app.appJwt().split('.');
    const t = Math.floor(clock.at / 1000);
    expect(part(head)).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(part(claims)).toEqual({ iat: t - 60, exp: t + 540, iss: '42' });
    const ok = createVerify('RSA-SHA256')
      .update(`${head}.${claims}`)
      .verify(createPublicKey(publicKey), Buffer.from(sig, 'base64url'));
    expect(ok).toBe(true);
  });

  it('caches an installation token, one request in flight, new one after expiry', async () => {
    const h = harness((s) =>
      s.url.endsWith('/access_tokens') ? tokenAnswer(h.clock) : new Response('{}')
    );
    const [a, b] = await Promise.all([h.app.installationToken(7), h.app.installationToken('7')]);
    expect([a, b]).toEqual(['ghs_secret_token', 'ghs_secret_token']);
    await h.app.installationToken(7);
    expect(h.seen).toHaveLength(1);
    expect(h.seen[0]?.method).toBe('POST');
    expect(h.seen[0]?.url).toBe('https://api.github.com/app/installations/7/access_tokens');
    h.clock.at += 3_600_000 - 59_000;
    await h.app.installationToken(7);
    expect(h.seen).toHaveLength(2);
  });

  it('sends a typed request with the right headers, query and body', async () => {
    const h = harness((s) =>
      s.url.includes('access_tokens') ? tokenAnswer(h.clock) : Response.json({ n: 1 })
    );
    const out = await h.app.request<{ n: number }>(7, 'post', '/repos/o/r/issues', {
      body: { title: 't' },
      query: { per_page: 5, skip: undefined },
      headers: { 'x-extra': 'y' },
    });
    const call = h.seen[1];
    expect(out).toEqual({ n: 1 });
    expect(call?.url).toBe('https://api.github.com/repos/o/r/issues?per_page=5');
    expect(call?.method).toBe('POST');
    expect(call?.body).toBe('{"title":"t"}');
    expect(call?.headers).toMatchObject({
      authorization: 'Bearer ghs_secret_token',
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'x-extra': 'y',
    });
  });

  it('calls as the App with the JWT', async () => {
    const h = harness(() => Response.json({ slug: 'x' }));
    await h.app.request('app', 'GET', '/app');
    expect(h.seen[0]?.headers['authorization']).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it('maps an error answer to GithubApiError with no secret in the text', async () => {
    const h = harness((s) =>
      s.url.includes('access_tokens')
        ? tokenAnswer(h.clock)
        : Response.json({ message: 'Not Found' }, { status: 404 })
    );
    const error = await h.app.request(7, 'GET', '/repos/o/missing').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubApiError);
    expect(error).toMatchObject({ status: 404, githubMessage: 'Not Found' });
    const text = `${(error as Error).message}${(error as Error).stack}`;
    expect(text).not.toContain('ghs_secret_token');
    expect(text).not.toContain('PRIVATE KEY');
  });

  it('mints anew after a 401', async () => {
    let n = 0;
    const h = harness((s) =>
      s.url.includes('access_tokens')
        ? tokenAnswer(h.clock, `t${++n}`)
        : Response.json({ message: 'Bad credentials' }, { status: 401 })
    );
    await expect(h.app.request(7, 'GET', '/x')).rejects.toBeInstanceOf(GithubApiError);
    await expect(h.app.request(7, 'GET', '/x')).rejects.toBeInstanceOf(GithubApiError);
    expect(n).toBe(2);
  });
});
