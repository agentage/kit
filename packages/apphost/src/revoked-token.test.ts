import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudLog } from './cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const ID = `tok_${'a'.repeat(20)}`;
const patOf = (jti: string) => `Bearer aga_${jwtOf({ jti, scope: 'mcps:read' })}`;
const PAT = patOf(ID);
const OTHER = patOf(`tok_${'b'.repeat(20)}`);
const COOKIE = { cookie: 'better-auth.session_token=s1.sig' };
const RESOURCE = `Bearer resource_metadata="${OWN}/.well-known/oauth-protected-resource`;

// A part that checks no token, as the part of a public tool.
const openPart = async (id: string) => {
  const up = await upstream(docOf(id, ['api', 'mcp']));
  const calls: string[] = [];
  up.custom = (req, res) => {
    if (!req.url?.startsWith(`/mcp/${id}`) && !req.url?.startsWith(`/api/${id}/`)) return false;
    let text = '';
    req.on('data', (chunk) => (text += String(chunk)));
    req.on('end', () => {
      const { method = 'GET' } = JSON.parse(text || '{}') as { method?: string };
      calls.push(method);
      const result = method === 'tools/list' ? { tools: [{ name: `${id}_a` }] } : { content: [] };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
    return true;
  };
  return { id, up, calls };
};

const start = async (status?: Parameters<typeof exchangeAuth>[0]) => {
  const parts = [await openPart('alpha'), await openPart('beta')];
  const auth = exchangeAuth(status);
  const lines: string[] = [];
  const rows = {
    extensions: parts.map(({ id }) => ({ id, expose: { api: 'public', mcp: 'public' } })),
    upstreams: parts.map(({ id, up }) => ({ id, address: up.address })),
    gateway: { enabled: true, sources: ['alpha', 'beta'] },
  };
  const env = await cloudEnv(rows, { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' });
  const log = cloudLog('0.0.0', (line) => lines.push(line));
  const { call } = (host = await startCloud(env, {
    fetcher: auth.fetcher,
    log,
    revokedEveryMs: 20,
  }));
  const send = async (path: string, method: string, authorization = PAT) => {
    const params =
      method === 'initialize'
        ? {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 't', version: '1' },
          }
        : method === 'tools/call'
          ? { name: 'beta_a', arguments: {} }
          : {};
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization,
    };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
    const { status: code, headers: sent } = await call(path, { method: 'POST', headers, body });
    return [code, sent['www-authenticate']];
  };
  const all = async (path: string, authorization = PAT) => [
    await send(path, 'initialize', authorization),
    await send(path, 'tools/list', authorization),
    await send(path, 'tools/call', authorization),
  ];
  // Two more reads began, so the first of them is done.
  const polled = async (revoked: string[] | null) => {
    auth.state.revoked = revoked;
    const seen = auth.state.listReads;
    await vi.waitFor(() => expect(auth.state.listReads).toBeGreaterThan(seen + 1), 10_000);
  };
  const called = () => parts.flatMap(({ calls }) => calls).length;
  return { auth, lines, call, all, send, polled, called };
};

const OK = [200, undefined];
const REFUSED = [401, `${RESOURCE}/mcp"`];

describe('a used token that auth revoked', () => {
  it('is a 401 of /mcp after the next poll: no kept token, no kept list, no call', async () => {
    const { auth, all, polled, called } = await start();
    expect(await all('/mcp')).toEqual([OK, OK, OK]);
    await polled([ID]);
    const [asked, reached] = [auth.calls.length, called()];
    expect(await all('/mcp')).toEqual([REFUSED, REFUSED, REFUSED]);
    expect([auth.calls.length, called()]).toEqual([asked, reached]);
  });

  it('is a 401 on /mcp/{id} and /api/{id} too, with the header of that path', async () => {
    const { call, all, polled } = await start();
    const read = async (headers: Record<string, string>) => {
      const answer = await call('/api/alpha/x', { headers });
      return [answer.status, answer.headers['www-authenticate']];
    };
    expect([await read({ authorization: PAT }), ...(await all('/mcp/beta'))]).toEqual(
      Array(4).fill(OK)
    );
    await polled([ID]);
    const refused = [401, `${RESOURCE}/mcp/beta"`];
    expect(await all('/mcp/beta')).toEqual([refused, refused, refused]);
    expect(await read({ authorization: PAT })).toEqual([401, `${RESOURCE}"`]);
    const git = `Basic ${Buffer.from(`git:${PAT.slice(7)}`).toString('base64')}`;
    expect(await read({ authorization: git })).toEqual([401, `${RESOURCE}"`]);
    expect(await read(COOKIE)).toEqual(OK);
  });

  it('is a 401 also when auth refused it the first source (a kept 403)', async () => {
    const { send, polled } = await start((_input, id) => (id === 'alpha' ? 403 : 201));
    expect(await send('/mcp', 'tools/call')).toEqual(OK);
    await polled([ID]);
    expect(await send('/mcp', 'tools/call')).toEqual(REFUSED);
  });
});

describe('what the list does not change', () => {
  it('a token that is not on it: same answers, same kept token', async () => {
    const { auth, all, polled } = await start();
    expect(await all('/mcp', OTHER)).toEqual([OK, OK, OK]);
    await polled([ID]);
    const asked = auth.calls.length;
    expect(await all('/mcp', OTHER)).toEqual([OK, OK, OK]);
    expect(auth.calls.length).toBe(asked);
  });

  it('a list that cannot be read: the host serves on and logs a warning', async () => {
    const { lines, all, polled } = await start();
    await polled(null);
    expect(await all('/mcp')).toEqual([OK, OK, OK]);
    // The reader tries again after 1 s, then it warns.
    const warned = () => lines.some((line) => line.includes('revoked list not read'));
    await vi.waitFor(() => expect(warned()).toBe(true), 10_000);
  });

  it('a list that cannot be read any more: the last one holds', async () => {
    const { all, polled } = await start();
    await polled([ID]);
    await polled(null);
    expect(await all('/mcp')).toEqual([REFUSED, REFUSED, REFUSED]);
    expect(await all('/mcp', OTHER)).toEqual([OK, OK, OK]);
  });
});
