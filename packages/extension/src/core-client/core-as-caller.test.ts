import { describe, expect, it } from 'vitest';
import { coreAsCaller } from './core-as-caller.js';

const CORE = 'https://core.example.test';
const TOKEN = 'Bearer aga_a.b.c';

const recorder = () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Response.json({ success: true, data: {} });
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
};

const requestOf = (headers: Record<string, string>) => ({
  header: (name: string) => headers[name.toLowerCase()],
});

describe('coreAsCaller: the caller token to an api path of the core host', () => {
  it('sends only the authorization of the caller to the fixed core origin', async () => {
    const { calls, fetch } = recorder();
    const req = requestOf({ authorization: TOKEN, cookie: 'a=1', host: 'evil.test' });
    const call = coreAsCaller(req, { env: { AGENTAGE_CORE_URL: `${CORE}/x/` }, fetch });
    await call('/api/market/items?n=1', { method: 'POST', body: '{}' });
    const [{ url, init }] = calls as [(typeof calls)[number]];
    expect([url, init.method, init.body, init.redirect]).toEqual([
      `${CORE}/api/market/items?n=1`,
      'POST',
      '{}',
      'error',
    ]);
    expect(init.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: TOKEN,
    });
  });

  it('takes any path segment and a query with dots', async () => {
    const { calls, fetch } = recorder();
    const call = coreAsCaller(requestOf({}), { url: CORE, fetch });
    await call("/api/users/a@b.test/at/2026-12-13T09:54:48Z;v=1,(x)!*'?from=../x");
    expect(calls[0]?.url).toBe(
      `${CORE}/api/users/a@b.test/at/2026-12-13T09:54:48Z;v=1,(x)!*'?from=../x`
    );
  });

  it('with no caller token sends none', async () => {
    const { calls, fetch } = recorder();
    await coreAsCaller(requestOf({}), { url: CORE, fetch })('/api/market');
    expect(calls[0]?.init.headers).toEqual({ accept: 'application/json' });
  });

  it.each([
    'https://evil.test/api/x',
    '//evil.test/api/x',
    '/app/x',
    '/api/x/../../y',
    '/api/market/%2e%2e/%2e%2e/app/users',
    '/api/x/%2E%2E/%2e%2E/y',
    '/api',
    'api/x',
  ])('refuses %s: not an api path of the core', async (path) => {
    const { calls, fetch } = recorder();
    const call = coreAsCaller(requestOf({ authorization: TOKEN }), { url: CORE, fetch });
    await expect(call(path)).rejects.toThrow(/not an api path/);
    expect(calls).toEqual([]);
  });

  it('refuses with no core address', async () => {
    const call = coreAsCaller(requestOf({ authorization: TOKEN }), { env: {} });
    await expect(call('/api/market')).rejects.toThrow(/no core address/);
  });
});
