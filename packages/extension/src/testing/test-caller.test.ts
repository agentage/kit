import { afterEach, describe, expect, it } from 'vitest';
import { type ApiContext } from '../api/routes.js';
import { type Caller } from '../auth/token-check.js';
import { startTestServer, type TestServer, type TestVerb } from './test-server.js';

const create = ({ route }: ApiContext) => {
  route('get', '/open', { summary: 'Open', scope: 'public' }, ({ caller }) => caller?.sub ?? null);
  route(
    'get',
    '/maybe',
    { summary: 'Maybe', scope: 'optional' },
    ({ caller }) => caller?.sub ?? null
  );
  route('get', '/read', { summary: 'Read' }, ({ caller }) => caller.sub);
  route('post', '/write', { summary: 'Write', scope: 'write' }, () => 'written');
};

let server: TestServer | undefined;
afterEach(async () => server?.close());

const statuses = async (caller: Caller | null) => {
  server = await startTestServer({ create, caller });
  const paths = ['/open', '/maybe', '/read'];
  const reads = await Promise.all(paths.map((path) => server!.fetch(`/api/test${path}`)));
  const write = await server.fetch('/api/test/write', { method: 'POST' });
  return [...reads, write].map((res) => res.status);
};

describe('startTestServer({ caller })', () => {
  it('as a read caller: each route gets the caller, write is 403', async () => {
    expect(await statuses({ sub: 'usr_1', scopes: ['test:read'] })).toEqual([200, 200, 200, 403]);
    expect(await (await server!.fetch('/api/test/maybe')).json()).toEqual({
      success: true,
      data: 'usr_1',
    });
  });

  it('as anonymous: public and optional answer with no caller, the scoped routes 401', async () => {
    expect(await statuses(null)).toEqual([200, 200, 401, 401]);
    expect(await (await server!.fetch('/api/test/open')).json()).toEqual({
      success: true,
      data: null,
    });
  });

  it('answers an unmatched path 404 before any token check, anonymous too', async () => {
    server = await startTestServer({ create, caller: null });
    expect((await server.fetch('/api/test/machines')).status).toBe(404);
    expect((await server.fetch('/api/test/read')).status).toBe(401);
  });
});

describe('startTestServer({ scopes })', () => {
  const write = async (scopes: TestVerb[]) => {
    server = await startTestServer({ create, scopes });
    return server.fetch('/api/test/write', { method: 'POST' });
  };

  it('without the verb a write route is 403, with it 200', async () => {
    expect((await write(['read'])).status).toBe(403);
    await server?.close();
    const ok = await write(['write']);
    expect([ok.status, await ok.json()]).toEqual([200, { success: true, data: 'written' }]);
  });

  it('holds <id>:<verb> as usr_test; [] holds none, so a read route is 403', async () => {
    server = await startTestServer({ create, scopes: ['admin'] });
    expect(await (await server.fetch('/api/test/read')).json()).toEqual({
      success: true,
      data: 'usr_test',
    });
    await server.close();
    server = await startTestServer({ create, scopes: [] });
    expect((await server.fetch('/api/test/read')).status).toBe(403);
  });

  it('refuses caller and scopes together; caller: null is still anonymous (401)', async () => {
    const both = startTestServer({ create, caller: null, scopes: ['write'] });
    await expect(both).rejects.toThrow('startTestServer: caller or scopes, not both');
    server = undefined;
    expect(await statuses(null)).toEqual([200, 200, 401, 401]);
  });
});
