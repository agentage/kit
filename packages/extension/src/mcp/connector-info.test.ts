import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { startTestMcp, type TestServer } from '../testing/test-server.js';
import { mountWithConnector } from './connector.js';
import { type ConnectorInfo } from './connector-info.js';
import { type McpAppOptions } from './mcp-app.js';
import { createToolRegistry, type McpContext, toolResult } from './tools.js';

const LIST = { ttlMs: 21_600_000, cacheScope: 'public' } as const;
const RESULT = { ttlMs: 600_000, cacheScope: 'public' } as const;
const INFO: ConnectorInfo = {
  name: 'find-things',
  title: 'Find things',
  websiteUrl: 'https://things.example/mcp',
  instructions: 'Use search.',
  cache: { list: LIST, result: RESULT },
};

const partOf = (info?: ConnectorInfo) => (ctx: McpContext) => {
  const spec = { description: 'd', input: z.object({}), scope: 'public' as const };
  ctx.tool('echo', spec, () => ({}));
  ctx.instructions('Of the mcp tools.');
  ctx.connector('search', spec, () => ({ ok: 1 }));
  ctx.connector('refuse', spec, () => toolResult('no', { isError: true }));
  if (info) ctx.connectorInfo(info);
};

let server: TestServer | undefined;
afterEach(async () => server?.close());

type Json = Record<string, unknown>;
const ERAS = ['2025-11-25', '2026-07-28'] as const;
const modernMeta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

const ask = async (era: string, method: string, params: Json = {}, path = '/connector') => {
  const modern = era === '2026-07-28';
  const name = params['name'] as string | undefined;
  const res = await server!.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': era,
      ...(modern && { 'mcp-method': method, ...(name && { 'mcp-name': name }) }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: modern ? { ...params, _meta: modernMeta } : params,
    }),
  });
  const text = await res.text();
  const data = text.split('\n').find((line) => line.startsWith('data:'));
  return (JSON.parse(data?.slice(5) ?? text) as { result: Json }).result;
};

const HELLO = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 't', version: '1' },
};

describe('ctx.connectorInfo', () => {
  it('names the connector on initialize; /mcp stays as it was', async () => {
    server = await startTestMcp({ create: partOf(INFO) });
    const hello = await ask('2025-11-25', 'initialize', HELLO);
    expect(hello).toMatchObject({
      serverInfo: { name: 'find-things', title: 'Find things', websiteUrl: INFO.websiteUrl },
      instructions: 'Use search.',
    });
    const own = await ask('2025-11-25', 'initialize', HELLO, '/mcp');
    expect(own['serverInfo']).toEqual({ name: 'agentage-test', version: expect.any(String) });
    expect(own['instructions']).toBe('Of the mcp tools.');
    const listed = await ask('2025-11-25', 'tools/list', {}, '/mcp');
    expect(Object.keys(listed)).toEqual(['tools']);
  });

  it.each(ERAS)(
    '%s: the list has its hint twice, a result in _meta, an error none',
    async (era) => {
      server = await startTestMcp({ create: partOf(INFO) });
      const list = await ask(era, 'tools/list');
      expect(list).toMatchObject({ ...LIST, _meta: LIST });
      expect((list['tools'] as Json[]).map((tool) => tool['name'])).toEqual(['search', 'refuse']);
      const result = await ask(era, 'tools/call', { name: 'search', arguments: {} });
      expect(result['_meta']).toMatchObject(RESULT);
      expect(result['ttlMs']).toBeUndefined();
      const error = await ask(era, 'tools/call', { name: 'refuse', arguments: {} });
      expect([error['isError'], (error['_meta'] as Json)?.['ttlMs']]).toEqual([true, undefined]);
    }
  );

  it('without it the connector answers as before', async () => {
    server = await startTestMcp({ create: partOf() });
    const hello = await ask('2025-11-25', 'initialize', HELLO);
    expect(hello['serverInfo']).toEqual({ name: 'agentage-test', version: expect.any(String) });
    expect(hello['instructions']).toBeUndefined();
    expect(Object.keys(await ask('2025-11-25', 'tools/list'))).toEqual(['tools']);
  });

  it('refuses a bad value and a second call', () => {
    const { connectorInfo } = createToolRegistry();
    expect(() => connectorInfo({ name: 'two words' })).toThrow(/connectorInfo/);
    expect(() => connectorInfo({ name: 'a', websiteUrl: 'javascript:alert(1)' })).toThrow(/url/i);
    connectorInfo({ name: 'a' });
    expect(() => connectorInfo({ name: 'a' })).toThrow('connectorInfo is set twice');
  });

  it('a public cache is refused for a tool or a list that needs a token', async () => {
    const closed = (ctx: McpContext) => {
      ctx.connector('mine', { description: 'd', input: z.object({}) }, () => ({}));
      ctx.connectorInfo({ name: 'a', cache: { result: RESULT } });
    };
    await expect(startTestMcp({ create: closed })).rejects.toThrow('tool mine needs a caller');
    const { connector, connectors } = createToolRegistry();
    connector('open', { description: 'd', input: z.object({}), scope: 'public' }, () => ({}));
    const options = {
      pkg: { version: '1.0.0', agentage: { id: 'test' } },
      tools: [],
      listing: 'token',
      connectorInfo: { name: 'a', cache: { list: LIST } },
    } as unknown as McpAppOptions;
    const app = { use() {}, post() {}, all() {}, get() {} };
    expect(() => mountWithConnector(app as never, options, connectors)).toThrow('mcp.listing open');
  });
});
