import { Agent, type IncomingMessage, request, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudLog } from '../cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  OWN_HOST,
  type Rows,
  startCloud,
  type Started,
  upstream,
} from '../test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from '../test-support/exchange-auth.js';

type Json = Record<string, unknown>;
interface PartCall {
  headers: IncomingMessage['headers'];
  method: string;
  params: Json;
}
type Reply = (call: PartCall, res: ServerResponse) => Json | undefined;

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const patOf = (n: string) => `aga_${jwtOf({ jti: `tok_${n.repeat(20)}`, scope: 'mcps:read' })}`;
const PAT = patOf('a');
const OTHER = patOf('b');
const toolsOf = (id: string) => [{ name: `${id}_a`, extra: 1 }, { name: `${id}_b` }];

// A part with two tools; reply takes a tools/call over (undefined: it answered by itself).
const partOf = async (id: string, reply?: Reply, serves: 'api' | 'mcp' = 'mcp') => {
  const up = await upstream(docOf(id, [serves]));
  const calls: PartCall[] = [];
  up.custom = (req, res) => {
    if (req.url !== `/mcp/${id}`) return false;
    void (async () => {
      let text = '';
      for await (const chunk of req) text += String(chunk);
      const { method, params } = JSON.parse(text) as PartCall;
      const call = { headers: req.headers, method, params };
      calls.push(call);
      const listed = method === 'tools/list' && { result: { tools: toolsOf(id) } };
      const answer = listed || (reply ? reply(call, res) : { result: { content: [], from: id } });
      if (!answer) return;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...answer }));
    })();
    return true;
  };
  const called = () => calls.filter((c) => c.method === 'tools/call');
  return { id, serves, up, calls, called };
};
type Part = Awaited<ReturnType<typeof partOf>>;

const start = async (
  parts: Part[],
  status?: Parameters<typeof exchangeAuth>[0],
  gateway: Rows['gateway'] | null = { enabled: true, sources: parts.map((p) => p.id) }
) => {
  const auth = exchangeAuth(status);
  const lines: string[] = [];
  const rows: Rows = {
    extensions: parts.map(({ id, serves }) => ({ id, expose: { [serves]: 'public' } })),
    upstreams: parts.map(({ id, up }) => ({ id, address: up.address })),
    ...(gateway && { gateway }),
  };
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' };
  const log = cloudLog('0.0.0', (line) => lines.push(line));
  host = await startCloud(await cloudEnv(rows, env), { fetcher: auth.fetcher, log });
  const at = host;
  const send = (method: string, params: Json = {}, headers: Record<string, string> = {}) =>
    at.call('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${PAT}`,
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
    });
  const ask = async (...sent: Parameters<typeof send>) => {
    const { body } = await send(...sent);
    const data = body.split('\n').find((line) => line.startsWith('data:'));
    return JSON.parse(data?.slice(5) ?? body) as { result?: Json; error?: Json };
  };
  const names = async (token = PAT) => {
    const { result } = await ask('tools/list', {}, { authorization: `Bearer ${token}` });
    return (result?.['tools'] as { name: string }[] | undefined)?.map((t) => t.name);
  };
  const events = () =>
    lines
      .map((line) => JSON.parse(line) as { fields: Json })
      .filter((line) => line.fields['event.name'] === 'mcp.gateway.call')
      .map((line) => line.fields);
  return { auth, lines, send, ask, names, events, call: at.call, port: at.port };
};

const pair = async () => [await partOf('alpha'), await partOf('beta')] as const;
const ALL = ['alpha_a', 'alpha_b', 'beta_a', 'beta_b'];
const scopeSeen = ({ headers }: PartCall) => {
  const payload = headers.authorization?.split('.')[1] ?? '';
  return (JSON.parse(Buffer.from(payload, 'base64url').toString()) as Json)['scope'];
};

// A browser client can read the answer and when to come back.
const READABLE = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': expect.stringContaining('Retry-After'),
  'retry-after': expect.any(String),
};

const cut: Part['up']['custom'] = (_req, res) => (res.destroy(), true);

describe('the merged list', () => {
  it('has the tools of every source; each part sees only its own token', async () => {
    const parts = await pair();
    const { send, ask, names, call } = await start([...parts]);
    expect(await names()).toEqual(ALL);
    const body = JSON.stringify({ method: 'tools/list' });
    expect((await call('/mcp/alpha', { method: 'POST', body })).status).toBe(200);
    expect(parts[0]?.calls.pop()?.headers.authorization).toBeUndefined();
    await ask('tools/call', { name: 'beta_a' });
    await send('tools/list', {}, { cookie: 'better-auth.session_token=s1.sig' });
    for (const { id, calls } of parts) {
      expect(calls.length).toBeGreaterThan(0);
      expect(new Set(calls.map(scopeSeen))).toEqual(new Set([`${id}:write`]));
      expect(JSON.stringify(calls)).not.toContain(PAT.slice(4));
      expect(JSON.stringify(calls)).not.toContain('better-auth');
    }
  });

  it('is kept for its caller only', async () => {
    const [alpha, beta] = await pair();
    const { names, ask } = await start([alpha, beta], (input, id) =>
      input.includes(OTHER) && id === 'beta' ? 403 : 201
    );
    expect(await names()).toEqual(ALL);
    expect(await names(OTHER)).toEqual(['alpha_a', 'alpha_b']);
    expect(await names()).toEqual(ALL);
    expect([alpha.calls.length, beta.calls.length]).toEqual([2, 1]);
    const other = { authorization: `Bearer ${OTHER}` };
    const { error } = await ask('tools/call', { name: 'beta_a' }, other);
    expect(error).toMatchObject({ code: -32602 });
    expect(beta.called()).toHaveLength(0);
  });

  it('leaves out a source that is down or that auth cannot serve now', async () => {
    const [alpha, beta] = await pair();
    const { names, ask, lines } = await start([alpha, beta], () => 201);
    const works = beta.up.custom;
    beta.up.custom = cut;
    expect(await names()).toEqual(['alpha_a', 'alpha_b']);
    expect(lines.join('')).toContain('"reason":"unreachable"');
    const { result } = await ask('tools/call', { name: 'beta_a' });
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain('beta gave no answer');
    beta.up.custom = works;
    // The failed list is kept for its caller for 5 s; a call does not wait for that.
    expect(await names()).toEqual(['alpha_a', 'alpha_b']);
    expect((await ask('tools/call', { name: 'beta_a' })).result).toMatchObject({ from: 'beta' });
    expect(await names(OTHER)).toEqual(ALL);
    await host?.stop();
    const gamma = await partOf('gamma');
    const next = await start([alpha, gamma], (_input, id) => (id === 'gamma' ? 503 : 201));
    expect(await next.names()).toEqual(['alpha_a', 'alpha_b']);
    const unsent = await next.ask('tools/call', { name: 'gamma_a' });
    expect(JSON.stringify(unsent.result)).toContain('The call was not sent');
  });

  it('is one for a credential, however its scheme is written', async () => {
    const alpha = await partOf('alpha');
    const { ask } = await start([alpha]);
    for (const scheme of ['Bearer', 'bearer', 'BEARER '])
      await ask('tools/list', {}, { authorization: `${scheme} ${PAT}` });
    expect(alpha.calls).toHaveLength(1);
  });

  it('is an error, not an empty list, when no source answers', async () => {
    const alpha = await partOf('alpha');
    const { ask } = await start([alpha]);
    alpha.up.custom = cut;
    expect((await ask('tools/list')).error).toMatchObject({ code: -32603 });
  });
});

describe('a rate limit on one source', () => {
  it('makes the list a 429, never a cut list', async () => {
    const { send, auth } = await start([...(await pair())], (_input, id) =>
      id === 'beta' ? 429 : 201
    );
    auth.state.retryAfter = '42';
    const answer = await send('tools/list');
    expect(answer.status).toBe(429);
    expect(answer.headers).toMatchObject({ ...READABLE, 'retry-after': '42' });
    const message = 'Too many sign-in checks. Try again later.';
    expect(JSON.parse(answer.body)).toMatchObject({ error: { code: 'RATE_LIMITED', message } });
  });

  it('leaves the others open for a call, and a call to it is not sent', async () => {
    const [alpha, beta] = await pair();
    const { ask } = await start([alpha, beta], (_input, id) => (id === 'beta' ? 429 : 201));
    expect((await ask('tools/call', { name: 'alpha_a' })).result).toMatchObject({ from: 'alpha' });
    const { result } = await ask('tools/call', { name: 'beta_a' });
    expect(JSON.stringify(result)).toContain('beta is not available now. The call was not sent.');
    expect(beta.calls).toEqual([]);
  });
});

describe('a call', () => {
  it('goes to the owner once and gives its result unchanged; one log event', async () => {
    const [alpha, beta] = await pair();
    const { ask, events, lines } = await start([alpha, beta]);
    const { result } = await ask('tools/call', { name: 'beta_a', arguments: { q: 's3cr3t' } });
    expect(result).toEqual({ content: [], from: 'beta' });
    expect([alpha.calls.length, beta.called().length]).toEqual([0, 1]);
    expect(beta.called()[0]?.params).toEqual({ name: 'beta_a', arguments: { q: 's3cr3t' } });
    expect(events()).toEqual([
      expect.objectContaining({
        'gen_ai.tool.name': 'beta_a',
        'agentage.sub': 'u1',
        'agentage.source': 'beta',
        'agentage.outcome': 'ok',
        'agentage.bytes_in': 14,
        'agentage.bytes_out': 28,
      }),
    ]);
    expect(lines.join('')).not.toContain('s3cr3t');
    expect(lines.join('')).not.toContain(PAT.slice(4));
  });

  it.each(['gamma_a', 'alpha', '__proto___a', `alpha_${'x'.repeat(200)}`])(
    'of the unknown tool %s reaches no part',
    async (name) => {
      const alpha = await partOf('alpha');
      const { ask, events } = await start([alpha]);
      const { error } = await ask('tools/call', { name });
      const message = `Tool ${name.slice(0, 64)} not found`;
      expect(error).toEqual({ code: -32602, message });
      expect(alpha.called()).toHaveLength(0);
      expect(String(events()[0]?.['gen_ai.tool.name']).length).toBeLessThanOrEqual(64);
    }
  );

  it('of a tool the part left off the list gets the answer of the part', async () => {
    const alpha = await partOf('alpha', (call, res) => {
      if (call.params['name'] !== 'alpha_wipe') return { error: { code: -32602, message: 'm' } };
      return void res.writeHead(403, { 'content-type': 'application/json' }).end('{}');
    });
    const { ask, names, events } = await start([alpha]);
    expect(await names()).not.toContain('alpha_wipe');
    const text = 'alpha refused the call.';
    expect((await ask('tools/call', { name: 'alpha_wipe' })).result).toEqual({
      isError: true,
      content: [{ type: 'text', text }],
    });
    const name = 'alpha_none';
    const { error } = await ask('tools/call', { name });
    expect(error).toEqual({ code: -32602, message: `Tool ${name} not found` });
    expect(events().map((e) => e['agentage.outcome'])).toEqual(['refused', 'unknown_tool']);
  });

  it.each([
    ['alpha:write', 'This token cannot call alpha_a: it needs alpha:write.'],
    ['beta:write', 'alpha refused the call.'],
    ['s3cr3t.internal', 'alpha refused the call.'],
  ])('that the part refuses for the scope %s says so', async (scope, text) => {
    const alpha = await partOf('alpha', (_call, res) => {
      const challenge = `Bearer error="insufficient_scope", scope="${scope}"`;
      return void res.writeHead(403, { 'www-authenticate': challenge }).end('s3cr3t');
    });
    const { ask, events } = await start([alpha]);
    const { result } = await ask('tools/call', { name: 'alpha_a' });
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text }] });
    expect(events()[0]?.['agentage.outcome']).toBe('refused');
  });

  const status =
    (code: number): Reply =>
    (_call, res) =>
      void res.writeHead(code, { 'content-type': 'text/plain' }).end();
  it.each<[string, Reply, Json]>([
    ['a cut connection', (_call, res) => void res.destroy(), { outcome: 'unreachable' }],
    ['a 421', status(421), { outcome: 'bad_answer' }],
    ['a 503', status(503), { outcome: 'bad_answer' }],
    ['a 401', status(401), { outcome: 'refused' }],
    ['an error', () => ({ error: { code: -32000, message: 'm' } }), { outcome: 'rpc_error' }],
    ['a failed tool', () => ({ result: { isError: true } }), { outcome: 'tool_error' }],
  ])('is sent once and answers isError: %s', async (_name, reply, { outcome }) => {
    const alpha = await partOf('alpha', reply);
    const { ask, events } = await start([alpha]);
    expect((await ask('tools/call', { name: 'alpha_a' })).result).toMatchObject({ isError: true });
    expect(alpha.called()).toHaveLength(1);
    expect(events()[0]?.['agentage.outcome']).toBe(outcome);
  });

  it('is an unknown tool when the part no longer has it', async () => {
    const alpha = await partOf('alpha', () => ({ error: { code: -32602, message: 'm' } }));
    const { ask } = await start([alpha]);
    expect((await ask('tools/call', { name: 'alpha_a' })).error).toMatchObject({ code: -32602 });
    expect(alpha.called()).toHaveLength(1);
  });

  const MODERN = '2026-07-28';
  const META = {
    'io.modelcontextprotocol/protocolVersion': MODERN,
    'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const MODERN_HEADERS = {
    'mcp-protocol-version': MODERN,
    'mcp-method': 'tools/call',
    'mcp-name': 'alpha_a',
  };
  it.each([
    ['2025-11-25', {}, {}],
    [MODERN, MODERN_HEADERS, { _meta: META }],
  ])('stops at the part when a %s client goes away', async (_era, headers, more) => {
    const closed = vi.fn();
    const alpha = await partOf('alpha', (_call, res) => void res.on('close', closed));
    const { port, events } = await start([alpha]);
    const req = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST' });
    req.on('error', () => undefined);
    for (const [name, value] of Object.entries({
      host: OWN_HOST,
      authorization: `Bearer ${PAT}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...headers,
    }))
      req.setHeader(name, value);
    const params = { name: 'alpha_a', ...more };
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }));
    await vi.waitFor(() => expect(alpha.called()).toHaveLength(1));
    expect(closed).not.toHaveBeenCalled();
    req.destroy();
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    await vi.waitFor(() => expect(events()[0]?.['agentage.outcome']).toBe('aborted'));
  });
});

describe('the view of a caller', () => {
  type Sources = Partial<Record<string, { on: boolean; hiddenTools: string[] }>>;
  const ON = { on: true, hiddenTools: [] };
  // eye answers the view; `see` gets the credential that auth swapped for the token it was sent.
  const startWithView = async (
    see: (credential: string) => Sources | undefined,
    status?: Parameters<typeof exchangeAuth>[0]
  ) => {
    const [alpha, beta] = await pair();
    const eye = await partOf('eye', undefined, 'api');
    const parts = [alpha, beta, eye];
    const gateway = { enabled: true, sources: ['alpha'], view: 'eye' };
    const started = await start(parts, status, gateway);
    const asked: IncomingMessage['headers'][] = [];
    eye.up.custom = (req, res) => {
      if (req.url !== '/api/eye/gateway/view') return false;
      asked.push(req.headers);
      const payload = req.headers.authorization?.split('.')[1] ?? '';
      const { jti } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { jti: string };
      const call = started.auth.calls[Number(jti.slice(3)) - 1];
      const sources = see(call?.authorization ?? '');
      res.writeHead(sources ? 200 : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { sources } }));
      return true;
    };
    return { ...started, alpha, beta, asked };
  };

  it('serves what is on, also an id that sources does not name; the rest is unknown', async () => {
    const view = {
      alpha: { on: false, hiddenTools: [] },
      beta: { on: true, hiddenTools: ['beta_b'] },
    };
    const { names, ask, alpha, beta, asked } = await startWithView(() => view);
    expect(await names()).toEqual(['beta_a']);
    const unknown = async (name: string) => (await ask('tools/call', { name })).error;
    for (const name of ['beta_b', 'alpha_a'])
      expect(await unknown(name)).toEqual({ code: -32602, message: `Tool ${name} not found` });
    expect([alpha.calls.length, beta.called().length]).toEqual([0, 0]);
    expect((await ask('tools/call', { name: 'beta_a' })).result).toMatchObject({ from: 'beta' });
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked)).not.toContain(PAT.slice(4));
    expect(asked[0]?.authorization).toBe(`Bearer ${xtOf('eye', 2)}`);
  });

  it('is never that of another caller', async () => {
    const { names, ask, beta } = await startWithView((credential) =>
      credential.includes(OTHER) ? { alpha: ON } : { beta: ON }
    );
    const [mine, others] = await Promise.all([names(), names(OTHER)]);
    expect([mine, others]).toEqual([
      ['beta_a', 'beta_b'],
      ['alpha_a', 'alpha_b'],
    ]);
    const other = { authorization: `Bearer ${OTHER}` };
    expect((await ask('tools/call', { name: 'beta_a' }, other)).error).toBeDefined();
    expect(beta.called()).toHaveLength(0);
  });

  it('is every tool of sources when auth refuses the view (403) or it fails', async () => {
    const refused = await startWithView(
      () => ({ beta: ON }),
      (_input, id) => (id === 'eye' ? 403 : 201)
    );
    expect(await refused.names()).toEqual(['alpha_a', 'alpha_b']);
    expect(refused.asked).toHaveLength(0);
    await host?.stop();
    const failing = await startWithView(() => undefined);
    expect(await failing.names()).toEqual(['alpha_a', 'alpha_b']);
    expect(failing.lines.join('')).toContain('"reason":"no_answer"');
    expect(failing.lines.join('')).not.toContain(PAT.slice(4));
  });

  const NOT_SENT = 'alpha is not available now. The call was not sent.';
  const callOf = (name: string) => ['tools/call', { name }] as const;

  it.each([
    ['its extension fails', 201],
    ['auth cannot serve it', 503],
    ['a rate limit stops it', 429],
  ])('stops each call, with no good view, when %s', async (_name, code) => {
    const { ask, alpha, events } = await startWithView(
      () => undefined,
      (_input, id) => (id === 'eye' ? code : 201)
    );
    const { result } = await ask(...callOf('alpha_a'));
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text: NOT_SENT }] });
    expect((await ask(...callOf('gamma_a'))).error).toMatchObject({ code: -32602 });
    expect(alpha.calls).toEqual([]);
    expect(events()[0]).toMatchObject({ 'agentage.outcome': 'no_view' });
  });

  it('lets a call run on the rights of the token when auth refuses the view (403)', async () => {
    const { ask, alpha } = await startWithView(
      () => undefined,
      (_input, id) => (id === 'eye' ? 403 : 201)
    );
    expect((await ask(...callOf('alpha_a'))).result).toMatchObject({ from: 'alpha' });
    expect(alpha.called()).toHaveLength(1);
  });

  it('is asked at the next request after a rate limit; until then the list is a 429', async () => {
    let code = 429;
    const { send, names } = await startWithView(
      () => ({ beta: ON }),
      (_input, id) => (id === 'eye' ? code : 201)
    );
    expect((await send('tools/list')).status).toBe(429);
    code = 201;
    expect(await names()).toEqual(['beta_a', 'beta_b']);
  });

  it('opens no source that auth refuses', async () => {
    const { names, beta } = await startWithView(
      () => ({ alpha: ON, beta: ON }),
      (_input, id) => (id === 'beta' ? 403 : 201)
    );
    expect(await names()).toEqual(['alpha_a', 'alpha_b']);
    expect(beta.calls).toHaveLength(0);
  });
});

describe('sign-in and transport', () => {
  const DOCUMENT = '/.well-known/oauth-protected-resource/mcp';
  const CHALLENGE = `Bearer resource_metadata="${OWN}${DOCUMENT}"`;

  it.each([
    ['no credential', { authorization: '' }, 0],
    ['a cookie only', { authorization: '', cookie: 'better-auth.session_token=s1.sig' }, 0],
    ['a credential auth refuses', {}, 1],
    ['an unreadable one', { authorization: 'Bearer' }, 0],
  ])('answers %s with a 401 that names /mcp', async (_name, headers, asked) => {
    const parts = await pair();
    const { send, auth } = await start([...parts], () => 401);
    const answer = await send('initialize', {}, headers);
    expect(answer.status).toBe(401);
    expect(answer.headers).toMatchObject({
      'www-authenticate': CHALLENGE,
      'access-control-allow-origin': '*',
      'access-control-expose-headers': expect.stringContaining('WWW-Authenticate'),
      'cache-control': 'no-store',
    });
    expect(auth.calls).toHaveLength(asked);
    expect(parts.flatMap((p) => p.calls)).toEqual([]);
  });

  it('answers an outage of auth with a 503, never a 401', async () => {
    const { send } = await start([await partOf('alpha')], () => 503);
    const answer = await send('tools/list');
    expect(answer.status).toBe(503);
    expect(answer.headers).toMatchObject(READABLE);
  });

  it('counts one hit of the address limit for a request, however many sources it asks', async () => {
    const parts = [...(await pair()), await partOf('delta'), await partOf('gamma')];
    const { names, send } = await start(parts);
    const lists: (number | undefined)[] = [];
    for (let i = 0; i < 30; i++) lists.push((await names(patOf(String(i + 10))))?.length);
    expect(lists).toEqual(Array(30).fill(8));
    const late = await send('tools/list', {}, { authorization: `Bearer ${patOf('zz')}` });
    expect(late.status).toBe(429);
    expect(late.headers).toMatchObject(READABLE);
    expect(await names(patOf('10'))).toHaveLength(8);
  });

  it('serves the document that the 401 names', async () => {
    const { call } = await start([await partOf('alpha')]);
    const answer = await call(DOCUMENT);
    expect(answer.headers['access-control-allow-origin']).toBe('*');
    expect(JSON.parse(answer.body)).toEqual({
      resource: `${OWN}/mcp`,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
    });
  });

  it('answers OPTIONS and GET with no credential, and an answer is not stored', async () => {
    const { call, send, auth } = await start([await partOf('alpha')]);
    expect((await call('/mcp', { method: 'OPTIONS' })).status).toBe(204);
    for (const method of ['GET', 'DELETE', 'TRACE'])
      expect((await call('/mcp', { method })).status).toBe(405);
    expect(auth.calls).toEqual([]);
    const listed = await send('tools/list');
    expect([listed.status, listed.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(listed.headers['access-control-allow-origin']).toBe('*');
  });

  it.each([
    ['no key', null],
    ['enabled: false', { enabled: false, sources: ['alpha'] }],
  ])('is a 404 with %s, and /mcp/{id} answers as before', async (_name, gateway) => {
    const alpha = await partOf('alpha');
    const { send, call } = await start([alpha], undefined, gateway);
    expect((await send('tools/list')).status).toBe(404);
    expect((await call(DOCUMENT)).status).toBe(404);
    const body = JSON.stringify({ method: 'tools/list' });
    expect((await call('/mcp/alpha', { method: 'POST', body })).status).toBe(200);
  });

  it('refuses to start with no sign-in service', async () => {
    const gateway = { enabled: true, sources: ['alpha'] };
    const extensions = [{ id: 'alpha', expose: { mcp: 'public' } }];
    const env = await cloudEnv({ extensions, upstreams: [], gateway });
    await expect(startCloud(env)).rejects.toThrow('gateway needs a sign-in service');
  });

  it.each([true, false])('answers a body over 1 MB with 413 (length named: %s)', async (named) => {
    const { port } = await start([await partOf('alpha')]);
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const body = 'x'.repeat(1_100_000);
    const send = (sent: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const headers = {
          host: OWN_HOST,
          authorization: `Bearer ${PAT}`,
          ...(named && { 'content-length': sent.length }),
        };
        const o = { host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers, agent };
        const req = request(o, (res) => res.resume().on('end', () => resolve(res.statusCode)));
        req.on('error', reject);
        req.write(sent);
        req.end();
      });
    expect(await send(body)).toBe(413);
    expect(await send('{')).toBe(400);
    agent.destroy();
  });
});
