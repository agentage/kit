import { type ErrorRequestHandler } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { createMcpApp } from './mcp-app.js';
import { mcpSnapshot } from './snapshot.js';
import { createToolRegistry } from './tools.js';

const BUILD = { commit: '0'.repeat(40), buildTime: '2026-11-05T10:00:00Z' };
const PKG = { ...API_MANIFEST, agentage: { id: 'probe', parts: { mcp: true } } };
const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
};

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
const SCHEMA = 'https://json-schema.org/draft/2020-12/schema';
const ECHO = {
  name: 'probe_echo',
  description: 'Echo',
  inputSchema: { $schema: SCHEMA, type: 'object', properties: {} },
  outputSchema: { $schema: SCHEMA, type: 'object', properties: {}, additionalProperties: false },
};

let served: Served | undefined;
afterEach(async () => {
  await served?.close();
  served = undefined;
});

const app = async (listing: 'open' | 'token') => {
  const { tool, tools } = createToolRegistry();
  tool('echo', { description: 'Echo', input: z.object({}), output: z.object({}) }, () => ({}));
  served = await serveApp(
    createMcpApp({ pkg: PKG, build: BUILD, log: recordedLog().log, tools, listing })
  );
  return served;
};

const post = (url: string, body: unknown, headers: Record<string, string> = HEADERS) =>
  fetch(`${url}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });

const MODERN = { ...HEADERS, 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' };
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };

describe('mcp listing', () => {
  it('with listing token, tools/list is refused with 401, alone or in a batch', async () => {
    const s = await app('token');
    const res = await post(s.url, LIST, { ...HEADERS, agcid: 'b1dd0194c682e07410904b0e4e9e811e' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'tools/list needs a token',
        agcid: 'b1dd0194c682e07410904b0e4e9e811e',
      },
    });
    expect((await post(s.url, [{ jsonrpc: '2.0', method: 'notifications/x' }, LIST])).status).toBe(
      401
    );
    await expect(mcpSnapshot(`${s.url}/mcp`, '2025-11-25')).rejects.toThrow(/mcp answered 401/);
  });

  it('still answers initialize, and refuses a body that is not JSON', async () => {
    const s = await app('token');
    const init = await post(s.url, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      },
    });
    expect(init.status).toBe(200);
    const bad = await fetch(`${s.url}/mcp`, { method: 'POST', headers: HEADERS, body: '{nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32700 }, id: null });
  });
});

describe('the line of a refused request', () => {
  const OLD = { ...META, 'io.modelcontextprotocol/protocolVersion': '2025-06-18' };
  const PING = { jsonrpc: '2.0', id: 1, method: 'ping', params: { _meta: OLD } };

  const refused = async (body: unknown, headers: Record<string, string> = {}) => {
    const { log, lines } = recordedLog();
    const options = { pkg: PKG, build: BUILD, log, tools: [], listing: 'open' as const };
    served = await serveApp(createMcpApp(options));
    expect((await post(served.url, body, { ...HEADERS, ...headers })).status).toBe(400);
    return lines.find((line) => line['msg'] === 'mcp request refused');
  };

  it('names the method, or batch, or unparsed', async () => {
    expect(await refused(PING)).toMatchObject({ method: 'ping' });
    await served?.close();
    expect(await refused([PING])).toMatchObject({ method: 'batch' });
    await served?.close();
    expect(await refused({})).toMatchObject({ method: 'unparsed' });
  });

  it('cuts the protocol header to 20 characters', async () => {
    const line = await refused(PING, { 'mcp-protocol-version': 'v'.repeat(30) });
    expect(line).toMatchObject({ protocolHeader: 'v'.repeat(20) });
  });

  it('names the version of the _meta envelope, or of an initialize body', async () => {
    expect(await refused(PING)).toMatchObject({ bodyVersion: '2025-06-18' });
    await served?.close();
    const init = { ...PING, method: 'initialize', params: { protocolVersion: '2025-11-25' } };
    const line = await refused(init, { 'mcp-protocol-version': '2026-07-28' });
    expect(line).toMatchObject({ bodyVersion: '2025-11-25' });
  });

  it('says whether a session id was sent', async () => {
    expect(await refused(PING)).toMatchObject({ hasSession: false });
    await served?.close();
    expect(await refused(PING, { 'mcp-session-id': 's1' })).toMatchObject({ hasSession: true });
  });

  it('names the client of the body, else only the product of the User-Agent', async () => {
    const agent = { 'user-agent': 'bot/1.0 (+https://a.example)' };
    expect(await refused(PING, agent)).toMatchObject({ client: 't' });
    await served?.close();
    expect(await refused({}, agent)).toMatchObject({ client: 'bot' });
  });
});

describe('mcp wire per protocol era', () => {
  it('answers a 2025-11-25 client with a one-event SSE stream, anonymous while listing is open', async () => {
    const res = await post((await app('open')).url, LIST);
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const data = (await res.text()).split('\n').filter((line) => line.startsWith('data:'));
    expect(data).toHaveLength(1);
    const message = JSON.parse(data[0]?.slice(5) ?? '') as unknown;
    expect(message).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [ECHO] } });
  });

  it('answers a 2026-07-28 client with one JSON message carrying serverInfo', async () => {
    const res = await post((await app('open')).url, { ...LIST, params: { _meta: META } }, MODERN);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    const message = (await res.json()) as { id: number; result: Record<string, unknown> };
    expect([message.id, message.result['tools']]).toEqual([1, [ECHO]]);
    expect(message.result['_meta']).toEqual({
      'io.modelcontextprotocol/serverInfo': { name: 'agentage-probe', version: '0.1.0' },
    });
  });

  it('refuses a 2026-07-28 tools/list without _meta, naming what is missing', async () => {
    const res = await post((await app('open')).url, LIST, MODERN);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: {
        code: -32602,
        message: expect.stringContaining('_meta'),
        data: { envelope: { missing: ['_meta'] } },
      },
    });
  });

  it('lets a browser client send the MCP headers cross-origin, without credentials', async () => {
    const res = await fetch(`${(await app('open')).url}/mcp`, {
      method: 'OPTIONS',
      headers: { origin: 'https://a.example', 'access-control-request-method': 'POST' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('access-control-allow-headers')).toBe(
      'Authorization,Content-Type,agcid,traceparent,If-Match,If-None-Match,Mcp-Protocol-Version,Mcp-Method,Mcp-Name,Accept'
    );
  });
});

describe('a client that closes early', () => {
  it('mid-answer: one warn line, no error line, no second answer on the started response', async () => {
    const { lines, log } = recordedLog();
    const { tool, tools } = createToolRegistry();
    const spec = {
      description: 'Big',
      input: z.object({}),
      output: z.object({ text: z.string() }),
    };
    tool('big', spec, () => ({ text: 'x'.repeat(2 ** 24) }));
    const thrown: unknown[] = [];
    const after: ErrorRequestHandler = (err, _req, _res, next) => (thrown.push(err), next());
    const mcp = createMcpApp({ pkg: PKG, build: BUILD, log, tools, listing: 'open' });
    served = await serveApp(mcp.use(after));
    const params = { name: 'probe_big', arguments: {} };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params });
    const abort = new AbortController();
    const init = { method: 'POST', headers: HEADERS, body, signal: abort.signal };
    await (await fetch(`${served.url}/mcp`, init)).body?.getReader().read();
    abort.abort();
    await vi.waitFor(() => expect(lines.map((l) => l['msg'])).toContain('client closed early'));
    expect([lines.filter((l) => l['level'] === 'error'), thrown]).toEqual([[], []]);
  });
});

describe('tool registry', () => {
  it('refuses a bad name, a second registration and a missing description', () => {
    const { tool, tools } = createToolRegistry();
    const spec = { description: 'Echo', input: z.object({}), output: z.object({}) };
    tool('echo_v2-x', spec, () => ({}));
    expect(() => tool('Echo', spec, () => ({}))).toThrow(
      'tool name Echo: lowercase, digits, _ and -'
    );
    expect(() => tool('2echo', spec, () => ({}))).toThrow(/tool name/);
    expect(() => tool('echo_v2-x', spec, () => ({}))).toThrow('tool echo_v2-x is registered twice');
    expect(() => tool('quiet', { ...spec, description: '' }, () => ({}))).toThrow(
      'tool quiet needs a description: it routes the model'
    );
    expect(tools.map((entry) => entry.name)).toEqual(['echo_v2-x']);
  });
});

describe('mcp cookies', () => {
  it('serves a request that carries a Cookie and answers with no Set-Cookie', async () => {
    const s = await app('open');
    const res = await post(s.url, LIST, { ...HEADERS, cookie: 'session=s3cr3t' });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

it('refuses a batch of more than 8 tool calls before any of them runs', async () => {
  const s = await app('open');
  const batchOf = (n: number) =>
    Array.from({ length: n }, (_, id) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'probe_echo', arguments: {} },
    }));
  const refused = await post(s.url, batchOf(9));
  expect([refused.status, await refused.json()]).toEqual([
    400,
    {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Too many tools/call messages in one batch' },
    },
  ]);
  const twins = await post(s.url, [...batchOf(1), ...batchOf(1)]);
  expect([twins.status, await twins.json()]).toMatchObject([
    400,
    { id: null, error: { code: -32600, message: 'Two requests in one batch have the same id' } },
  ]);
  const taken = await post(s.url, batchOf(8));
  expect([taken.status, (await taken.text()).match(/"result"/g)?.length]).toEqual([200, 8]);
});

it('refuses a body over 1 MB with a JSON-RPC error', async () => {
  const s = await app('open');
  const res = await post(s.url, { ...LIST, pad: 'x'.repeat(1024 * 1024) });
  expect([res.status, await res.json()]).toEqual([
    413,
    { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Request body too large' } },
  ]);
  expect(res.headers.get('access-control-allow-origin')).toBe('*');
});
