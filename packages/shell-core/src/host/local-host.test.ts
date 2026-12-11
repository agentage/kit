import { describe, expect, it, vi } from 'vitest';
import { boundRequest, localScopes } from './local-host.js';

const call = (fetchImpl: ReturnType<typeof vi.fn>) => {
  const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
  return { url, app: new Headers(init.headers).get('X-Agentage-App'), init };
};
const quiet = async () => undefined;

describe('boundRequest', () => {
  it('calls /api/{id}{path} as its own app, no token', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}'));
    await boundRequest('probe', fetchImpl, quiet)('fixture', '/echo?msg=hi', {
      method: 'POST',
      headers: { 'X-Agentage-App': 'fixture' },
    });
    const c = call(fetchImpl);
    expect([c.url, c.app, c.init.method]).toEqual(['/api/probe/echo?msg=hi', 'probe', 'POST']);
    expect(new Headers(c.init.headers).has('Authorization')).toBe(false);
    expect(localScopes('probe')).toEqual(['probe:read', 'probe:write', 'probe:admin']);
  });

  it('a path that leaves /api/{id}/ is refused before any fetch', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const request = boundRequest('probe', fetchImpl, quiet);
    for (const path of ['/../fixture/secret', '/%2e%2e/fixture/x', '//evil.test/x'])
      await expect(request('probe', path, {}), path).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a 401 waits for the session read, then the app gets the Response; 403 and 503 read nothing', async () => {
    const order: string[] = [];
    const expired = vi.fn(async () => void order.push('read'));
    for (const status of [401, 403, 503]) {
      const fetchImpl = vi.fn(async () => new Response('{}', { status }));
      const res = await boundRequest('probe', fetchImpl, expired)('probe', '/x', {});
      order.push(String(res.status));
    }
    expect(order).toEqual(['read', '401', '403', '503']);
  });
});
