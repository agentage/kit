import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Started,
  upstream,
} from '../test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from '../test-support/exchange-auth.js';

type Json = Record<string, unknown>;

const hosts: Started[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stop()));
  closeUpstreams();
});

const LOCAL = { STUB_LOOPBACK_HTTP: '1', AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' };
const PAT = `aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}`, scope: 'gate:read' })}`;
const SENT = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  authorization: `Bearer ${PAT}`,
  cookie: 'better-auth.session_token=s1.sig',
};

// A part that records its calls and gives one tool.
const partOf = async (id: string) => {
  const up = await upstream(docOf(id, ['mcp']));
  const calls: { method: string; headers: Json }[] = [];
  up.custom = (req, res) => {
    if (req.url !== `/mcp/${id}`) return false;
    let text = '';
    req.on('data', (chunk) => (text += String(chunk)));
    req.on('end', () => {
      const { method } = JSON.parse(text) as { method: string };
      calls.push({ method, headers: req.headers });
      const result = method === 'tools/list' ? { tools: [{ name: `${id}_a` }] } : { from: id };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
    return true;
  };
  return { id, up, calls };
};
type Part = Awaited<ReturnType<typeof partOf>>;

const rowsOf = (parts: Part[]) => ({
  extensions: parts.map(({ id }) => ({ id, expose: { mcp: 'public' } })),
  upstreams: parts.map(({ id, up }) => ({ id, address: up.address })),
});

const started = async (...o: Parameters<typeof startCloud>) => {
  const host = await startCloud(...o);
  hosts.push(host);
  return host;
};

const startCore = async (far: Part, accepts?: string[]) => {
  const auth = exchangeAuth();
  const rows = { ...rowsOf([far]), ...(accepts && { accepts }) };
  const core = await started(await cloudEnv(rows, LOCAL), { fetcher: auth.fetcher });
  return { auth, call: core.call, url: `http://127.0.0.1:${core.port}` };
};

// near runs on this host, far on core; both hosts are real programs.
const pair = async (accepts?: string[], status?: Parameters<typeof exchangeAuth>[0]) => {
  const [near, far] = [await partOf('near'), await partOf('far')];
  const core = await startCore(far, accepts);
  const auth = exchangeAuth(status);
  const gateway = { enabled: true, sources: ['near', 'far'] };
  const rows = { ...rowsOf([near]), remotes: ['far'], gateway };
  const env = await cloudEnv(rows, { ...LOCAL, AGENTAGE_CORE_URL: core.url });
  const { call } = await started(env, { fetcher: auth.fetcher });
  const ask = async (method: string, params: Json = {}) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
    const answer = await call('/mcp', { method: 'POST', headers: SENT, body });
    const data = answer.body.split('\n').find((line) => line.startsWith('data:'));
    return JSON.parse(data?.slice(5) ?? answer.body) as { result?: Json; error?: Json };
  };
  const names = async () =>
    ((await ask('tools/list')).result?.['tools'] as { name: string }[]).map((t) => t.name);
  return { near, far, core, auth, ask, names, call };
};

describe('a source on core', () => {
  it('is listed and called there once, with a token of its own id only', async () => {
    const { far, core, auth, ask, names } = await pair(['far']);
    expect(await names()).toEqual(['far_a', 'near_a']);
    expect((await ask('tools/call', { name: 'far_a' })).result).toEqual({ from: 'far' });
    expect(far.calls.map(({ method }) => method)).toEqual(['tools/list', 'tools/call']);
    const n = auth.calls.findIndex(({ body }) => body.extension === 'far') + 1;
    for (const { headers } of far.calls) {
      expect(headers['authorization']).toBe(`Bearer ${xtOf('far', n)}`);
      expect(headers['cookie']).toBeUndefined();
    }
    expect(JSON.stringify(far.calls)).not.toContain(PAT.slice(4));
    expect(core.auth.calls).toEqual([]);
  });

  it.each([
    ['no accepts key', undefined],
    ['an empty one', []],
  ])('is left out when core has %s: the part is never reached', async (_name, accepts) => {
    const { far, core, ask, names } = await pair(accepts);
    expect(await names()).toEqual(['near_a']);
    expect((await ask('tools/call', { name: 'far_a' })).result).toMatchObject({ isError: true });
    expect([far.calls, core.auth.calls]).toEqual([[], []]);
  });

  it('is unknown to a caller that auth refuses for it: core is never called', async () => {
    const { far, ask, names } = await pair(['far'], (_input, id) => (id === 'far' ? 403 : 201));
    expect(await names()).toEqual(['near_a']);
    expect((await ask('tools/call', { name: 'far_a' })).error).toMatchObject({ code: -32602 });
    expect(far.calls).toEqual([]);
  });

  it('opens no direct path on this host: /mcp/{id} of it stays a 404', async () => {
    const { far, call } = await pair(['far']);
    const o = { method: 'POST', headers: SENT, body: '{"method":"tools/list"}' };
    expect((await call('/mcp/far', o)).status).toBe(404);
    expect(far.calls).toEqual([]);
  });
});

describe('the direct /mcp/{id} of core for a client', () => {
  it.each([
    ['no accepts key', undefined],
    ['accepts of the id', ['far']],
  ])('answers as before with %s', async (_name, accepts) => {
    const far = await partOf('far');
    const { auth, call } = await startCore(far, accepts);
    const body = '{"method":"tools/list"}';
    const send = async (headers: Record<string, string>) => {
      const answer = await call('/mcp/far', { method: 'POST', headers, body });
      const { status, headers: sent } = answer;
      return [status, sent['www-authenticate'], far.calls.pop()?.headers['authorization']];
    };
    expect(await send(SENT)).toEqual([200, undefined, `Bearer ${xtOf('far', 1)}`]);
    expect(await send({ authorization: `Bearer ${jwtOf({ sub: 'u1' })}` })).toEqual([
      200,
      undefined,
      `Bearer ${xtOf('far', 2)}`,
    ]);
    expect(await send({ cookie: SENT.cookie })).toEqual([200, undefined, undefined]);
    expect((await send({ authorization: 'Bearer' }))[0]).toBe(401);
    expect(auth.calls.map(({ body: asked }) => asked)).toEqual([
      { extension: 'far' },
      { extension: 'far' },
    ]);
  });
});
