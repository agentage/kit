import { describe, expect, it, vi } from 'vitest';
import { fail } from '../envelope/envelope.js';
import { recordedLog } from '../test-support/http.js';
import { createGatewayHandler, type GatewayHandlerOptions } from './gateway-handler.js';

type Json = Record<string, unknown>;
type Era = '2025-11-25' | '2026-07-28';

const ERAS: Era[] = ['2025-11-25', '2026-07-28'];
const MODERN = '2026-07-28';
const INFO = { name: 'agentage', version: '1.2.3' };
const SERVER_INFO = {
  'io.modelcontextprotocol/serverInfo': { name: 'agentage', version: '1.2.3' },
};
const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
const TOOL = {
  name: 'memory_search',
  description: 'Search',
  inputSchema: { type: 'object', properties: { q: { type: 'string', 'x-hint': 1 } } },
  futureField: { deep: [1, { a: null }] },
};

const messageOf = async (res: Response): Promise<Json> => {
  const text = await res.text();
  const data = text.split('\n').find((line) => line.startsWith('data:'));
  return JSON.parse(data?.slice(5) ?? text) as Json;
};

const gateway = (over: Partial<GatewayHandlerOptions> = {}) => {
  const { log, lines } = recordedLog();
  const list = vi.fn<GatewayHandlerOptions['list']>(async () => [TOOL]);
  const call = vi.fn<GatewayHandlerOptions['call']>(async () => ({ content: [] }));
  const instructions = vi.fn(async (): Promise<string | undefined> => 'Use the tools.');
  const handler = createGatewayHandler({ info: INFO, log, instructions, list, call, ...over });
  return { handler, lines, instructions, list, call };
};

const requestOf = (era: Era, method: string, params: Json = {}, init: RequestInit = {}) => {
  const modern = era === MODERN;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: 'Bearer t',
    'mcp-protocol-version': era,
    ...(modern && { 'mcp-method': method }),
    ...(modern && typeof params['name'] === 'string' && { 'mcp-name': params['name'] }),
  };
  const sent = modern ? { ...params, _meta: META } : params;
  const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: sent });
  return new Request('http://host/mcp', { method: 'POST', headers, body, ...init });
};

const CALL = { name: 'memory_search', arguments: { q: 'x' } };

describe('gateway handler, the opening of each era', () => {
  it('answers initialize, the initialized notification and ping on 2025', async () => {
    const { handler, list } = gateway();
    const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: INFO };
    const init = await handler(requestOf('2025-11-25', 'initialize', params));
    expect(init.headers.get('mcp-session-id')).toBeNull();
    expect((await messageOf(init))['result']).toEqual({
      protocolVersion: '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'agentage', version: '1.2.3' },
      instructions: 'Use the tools.',
    });
    const body = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect((await handler(requestOf('2025-11-25', '', {}, { body }))).status).toBe(202);
    const ping = await handler(requestOf('2025-11-25', 'ping'));
    expect((await messageOf(ping))['result']).toEqual({});
    expect(list).not.toHaveBeenCalled();
  });

  it('answers server/discover on 2026', async () => {
    const res = await gateway().handler(requestOf(MODERN, 'server/discover'));
    expect((await messageOf(res))['result']).toMatchObject({
      supportedVersions: [MODERN],
      capabilities: { tools: {} },
      instructions: 'Use the tools.',
      _meta: SERVER_INFO,
    });
  });

  const OPENING: Record<Era, [method: string, params: Json]> = {
    '2025-11-25': [
      'initialize',
      { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: INFO },
    ],
    [MODERN]: ['server/discover', {}],
  };
  it.each(ERAS)('opens with no instructions when there are none or they fail: %s', async (era) => {
    const fails = () => Promise.reject(new Error('s3cr3t host'));
    for (const instructions of [async () => undefined, fails]) {
      const { handler } = gateway({ instructions });
      const { result } = await messageOf(await handler(requestOf(era, ...OPENING[era])));
      expect(result).toMatchObject({ capabilities: { tools: {} } });
      expect(result).not.toHaveProperty('instructions');
    }
  });

  it('asks for the instructions only for an opening message', async () => {
    const { handler, instructions } = gateway();
    for (const method of ['ping', 'tools/list'])
      await (await handler(requestOf('2025-11-25', method))).text();
    expect(instructions).not.toHaveBeenCalled();
  });
});

describe('gateway handler, wrong parameters', () => {
  it.each<[Era, string, Json | undefined]>([
    ['2025-11-25', 'initialize', { protocolVersion: 42, capabilities: {}, clientInfo: INFO }],
    ['2025-11-25', 'initialize', undefined],
    ['2025-11-25', 'tools/list', { cursor: 5 }],
    [MODERN, 'tools/list', { cursor: 5 }],
  ])('answers -32602 with a short text: %s %s %j', async (era, method, params) => {
    const { handler, list, lines } = gateway();
    const sent = { jsonrpc: '2.0', id: 7, method, ...(params && { params }) };
    const init = era === MODERN ? {} : { body: JSON.stringify(sent) };
    const res = await handler(requestOf(era, method, params, init));
    const error = { code: -32602, message: `Invalid params for ${method}` };
    expect((await messageOf(res))['error']).toEqual(error);
    expect(list).not.toHaveBeenCalled();
    expect(lines).toMatchObject([{ level: 'warn', method, reason: expect.any(String) }]);
  });
});

describe('gateway handler, tools/list', () => {
  it('passes each tool unchanged; only 2026 carries the cache hints', async () => {
    const { handler, list } = gateway();
    const old = await messageOf(await handler(requestOf('2025-11-25', 'tools/list')));
    expect(old['result']).toEqual({ tools: [TOOL] });
    const modern = await messageOf(await handler(requestOf(MODERN, 'tools/list')));
    expect(modern['result']).toEqual({
      tools: [TOOL],
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
      _meta: SERVER_INFO,
    });
    expect(list.mock.lastCall?.[0].headers.get('authorization')).toBe('Bearer t');
  });
});

describe('gateway handler, a rate limited list', () => {
  const text = 'Too many sign-in checks. Try again later.';
  const list = () => Promise.reject(fail('RATE_LIMITED', text));

  it.each(ERAS)('rejects with the failure of the callback and logs no error: %s', async (era) => {
    const { handler, lines } = gateway({ list });
    await expect(handler(requestOf(era, 'tools/list'))).rejects.toMatchObject({ status: 429 });
    expect(lines.filter(({ level }) => level === 'error')).toEqual([]);
  });

  it('is an error of its own message in a batch with a call: the call ran', async () => {
    const { handler, call } = gateway({ list });
    const body = JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: CALL },
    ]);
    const res = await handler(requestOf('2025-11-25', '', {}, { body }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(text);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it.each(ERAS)('ends when the client goes away before the list is read: %s', async (era) => {
    const gone = new AbortController();
    const slow = () => new Promise<never>((_resolve, reject) => setTimeout(reject, 50));
    const { handler, lines } = gateway({ list: slow });
    const answer = handler(requestOf(era, 'tools/list', {}, { signal: gone.signal }));
    setTimeout(() => gone.abort(), 10);
    await expect(answer).resolves.toBeInstanceOf(Response);
    expect(lines.filter(({ level }) => level === 'error')).toEqual([]);
  });
});

describe.each(ERAS)('gateway handler on %s', (era) => {
  const resultOf = async (result: Json) => {
    const { handler } = gateway({ call: async () => result });
    return (await messageOf(await handler(requestOf(era, 'tools/call', CALL))))['result'];
  };

  it.each<[string, Json]>([
    [
      'any block and unknown fields',
      {
        content: [
          { type: 'text', text: 'a', futureKey: 1 },
          { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          { type: 'future_block', payload: { a: [1] } },
        ],
        structuredContent: { a: 1 },
        futureField: true,
        _meta: { own: 1 },
      },
    ],
    ['a tool error', { isError: true, content: [{ type: 'text', text: 'no such note' }] }],
    ['a result with no content', { structuredContent: { a: 1 } }],
  ])('passes a result unchanged: %s', async (_name, result) => {
    const added = {
      resultType: 'complete',
      _meta: { ...(result['_meta'] as Json), ...SERVER_INFO },
    };
    expect(await resultOf(result)).toEqual(era === MODERN ? { ...result, ...added } : result);
  });

  it('gives the callback the request, the name and the arguments', async () => {
    const { handler, call } = gateway();
    await messageOf(await handler(requestOf(era, 'tools/call', CALL)));
    await messageOf(await handler(requestOf(era, 'tools/call', { name: 'a_b' })));
    expect(call.mock.calls.map(([, name, args]) => [name, args])).toEqual([
      ['memory_search', { q: 'x' }],
      ['a_b', {}],
    ]);
    expect(call.mock.calls[0]?.[0].headers.get('authorization')).toBe('Bearer t');
  });

  it('answers an unknown tool as the SDK does, and refuses arguments that are no object', async () => {
    const { handler, call } = gateway({ call: async () => undefined });
    const unknown = await handler(requestOf(era, 'tools/call', CALL));
    expect(unknown.status).toBe(200);
    expect((await messageOf(unknown))['error']).toEqual({
      code: -32602,
      message: 'Tool memory_search not found',
    });
    const bad = await handler(requestOf(era, 'tools/call', { name: 'a_b', arguments: [1] }));
    expect((await messageOf(bad))['error']).toMatchObject({ code: -32602 });
    expect(call).not.toHaveBeenCalled();
  });

  it('cuts a long name of an unknown tool in the answer', async () => {
    const { handler } = gateway({ call: async () => undefined });
    const res = await handler(requestOf(era, 'tools/call', { name: 'n'.repeat(10_000) }));
    const message = `Tool ${'n'.repeat(64)} not found`;
    expect((await messageOf(res))['error']).toEqual({ code: -32602, message });
  });

  it('keeps what a callback throws in the log', async () => {
    const boom = () => {
      throw Object.assign(new Error('s3cr3t host'), { code: 5, data: 's3cr3t' });
    };
    const { handler, lines } = gateway({ list: boom, call: boom });
    const called = await messageOf(await handler(requestOf(era, 'tools/call', CALL)));
    expect(called['result']).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Internal error' }],
    });
    const listed = await messageOf(await handler(requestOf(era, 'tools/list')));
    expect(listed['error']).toEqual({ code: -32603, message: 'Internal error' });
    expect(JSON.stringify([called, listed])).not.toContain('s3cr3t');
    expect(lines.filter((line) => line['level'] === 'error')).toHaveLength(2);
  });

  it.each(['resources/list', 'subscriptions/listen', 'acme/none'])(
    'has no method %s',
    async (method) => {
      const res = await gateway().handler(requestOf(era, method, { notifications: {} }));
      expect(res.status).toBe(era === MODERN ? 404 : 200);
      expect(await messageOf(res)).toEqual({
        jsonrpc: '2.0',
        id: 7,
        error: { code: -32601, message: 'Method not found' },
      });
    }
  );

  it('aborts the call when the client goes away', async () => {
    const gone = new AbortController();
    let seen: AbortSignal | undefined;
    const call: GatewayHandlerOptions['call'] = (_request, _name, _args, signal) => {
      seen = signal;
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('stopped')))
      );
    };
    const { handler, lines } = gateway({ call });
    const answer = handler(requestOf(era, 'tools/call', CALL, { signal: gone.signal }));
    await vi.waitFor(() => expect(seen?.aborted).toBe(false));
    gone.abort();
    await vi.waitFor(() => expect(seen?.aborted).toBe(true));
    await answer;
    expect(lines.filter((line) => line['level'] === 'error')).toEqual([]);
  });
});

describe('gateway handler, transport', () => {
  it('answers a 2025 batch, a method it lacks beside a call included', async () => {
    const batch = ['tools/call', 'acme/none'].map((method, id) => ({
      jsonrpc: '2.0',
      id,
      method,
      params: CALL,
    }));
    const init = { body: JSON.stringify(batch) };
    const text = await (await gateway().handler(requestOf('2025-11-25', '', {}, init))).text();
    expect(text).toContain('"result":{"content":[]}');
    expect(text).toContain('"code":-32601,"message":"Method not found"');
  });

  it('refuses a batch of more than 8 calls before any of them runs', async () => {
    const { handler, call } = gateway();
    const batchOf = (n: number) => {
      const ids = Array.from({ length: n }, (_, id) => id);
      const batch = ids.map((id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: CALL }));
      return handler(requestOf('2025-11-25', '', {}, { body: JSON.stringify(batch) }));
    };
    const refused = await batchOf(9);
    expect([refused.status, await refused.json()]).toMatchObject([
      400,
      { error: { code: -32600 } },
    ]);
    expect(call).not.toHaveBeenCalled();
    await (await batchOf(8)).text();
    expect(call).toHaveBeenCalledTimes(8);
  });

  it('refuses two requests with one id in a batch, not ids of two types or notifications', async () => {
    const { handler, call } = gateway();
    const send = (...ids: unknown[]) => {
      const batch = ids.map((id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: CALL }));
      return handler(requestOf('2025-11-25', '', {}, { body: JSON.stringify(batch) }));
    };
    const refused = await send(1, 2, 1);
    expect([refused.status, await refused.json()]).toMatchObject([
      400,
      { error: { code: -32600, message: 'Two requests in one batch have the same id' } },
    ]);
    expect(call).not.toHaveBeenCalled();
    expect((await send(1, '1', undefined, undefined)).status).toBe(200);
  });

  it('names the request on the line of an SDK refusal', async () => {
    const { handler, lines } = gateway();
    await handler(requestOf(MODERN, 'tools/list', {}, { body: '{}' }));
    const fields = { method: 'unparsed', protocolHeader: MODERN, hasSession: false };
    expect(lines).toMatchObject([{ msg: 'mcp request refused', ...fields }]);
  });

  it('logs a body that cannot be read', async () => {
    const { handler, lines } = gateway();
    const body = new ReadableStream({ pull: (c) => c.error(new Error('cut')) });
    const init = { body, duplex: 'half' } as RequestInit;
    expect((await handler(requestOf('2025-11-25', 'ping', {}, init))).status).toBe(400);
    expect(lines).toMatchObject([{ level: 'warn', reason: 'cut' }]);
  });

  it('cuts a tool name of a request in the error log', async () => {
    const call = async () => Promise.reject(new Error('boom'));
    const { handler, lines } = gateway({ call });
    await (await handler(requestOf(MODERN, 'tools/call', { name: 'n'.repeat(500) }))).text();
    expect(lines[0]?.['agentage.where']).toBe('n'.repeat(64));
  });

  it('stops a 2025 call when the answer stream is cancelled', async () => {
    let seen: AbortSignal | undefined;
    const { handler } = gateway({
      call: (_request, _name, _args, signal) => {
        seen = signal;
        return new Promise(() => undefined);
      },
    });
    const res = await handler(requestOf('2025-11-25', 'tools/call', CALL));
    await vi.waitFor(() => expect(seen).toBeDefined());
    await res.body?.cancel();
    expect(seen?.aborted).toBe(true);
  });

  it.each(['GET', 'DELETE', 'PUT'])('answers %s with 405', async (method) => {
    const res = await gateway().handler(new Request('http://host/mcp', { method }));
    expect([res.status, res.headers.get('allow')]).toEqual([405, 'POST']);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toMatchObject({ error: { message: 'Method not allowed.' } });
  });

  it('lets a browser client send the MCP headers, without credentials', async () => {
    const res = await gateway().handler(new Request('http://host/mcp', { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('access-control-allow-headers')).toContain(
      'Authorization,Content-Type,agcid,traceparent,If-Match,If-None-Match,Mcp-Protocol-Version,Mcp-Method,Mcp-Name,Accept'
    );
  });

  it('refuses a body that is no JSON and one over 1 MB', async () => {
    const { handler, list } = gateway();
    const send = (body: string) => handler(requestOf('2025-11-25', 'tools/list', {}, { body }));
    expect((await send('{nope')).status).toBe(400);
    expect((await send(JSON.stringify('x'.repeat(1024 * 1024)))).status).toBe(413);
    expect(list).not.toHaveBeenCalled();
  });
});
