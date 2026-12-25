import { type Express } from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTokenCheck, remoteKeys } from '../auth/verify-token.js';
import { createPartApp } from '../server/app.js';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { postMcp, rpc } from '../test-support/part-fixture.js';
import { mountWithConnector } from './connector.js';
import { createMcpApp, type McpAppOptions } from './mcp-app.js';
import { createToolRegistry } from './tools.js';

const PKG = { ...API_MANIFEST, agentage: { id: 'probe', parts: { api: true, mcp: true } } };
const BUILD = { commit: '0'.repeat(40), buildTime: '2026-11-05T10:00:00Z' };
const ALL = ['probe_open', 'probe_plain', 'probe_read', 'probe_write', 'probe_admin'];
const spec = { description: 'd', input: z.object({}) };

let issuer: TestIssuer;
let served: Served | undefined;
beforeEach(async () => void (issuer = await startIssuer()));
afterEach(async () => {
  await served?.close();
  await issuer.close();
});

const optionsOf = (listing: McpAppOptions['listing'], checked: boolean) => {
  const { tool, tools } = createToolRegistry();
  tool('open', { ...spec, scope: 'public' }, () => ({}));
  tool('plain', spec, () => ({}));
  for (const scope of ['read', 'write', 'admin'] as const)
    tool(scope, { ...spec, scope }, () => ({}));
  const revoked = { has: () => false, loaded: () => true, fresh: () => true };
  const { keys } = remoteKeys(issuer.url);
  const deps = { issuer: issuer.url, audience: AUDIENCE, id: 'probe', origin: ORIGIN };
  const tokenCheck = checked ? createTokenCheck({ ...deps, keys, revoked }) : undefined;
  return { pkg: PKG, build: BUILD, log: recordedLog().log, tools, listing, tokenCheck };
};

const start = async (listing: McpAppOptions['listing'] = 'open', checked = true) => {
  served = await serveApp(createMcpApp(optionsOf(listing, checked)));
  return served.url;
};

const listOf = async (url: string, bearer?: string) => {
  const { res, body } = await rpc(url, 'tools/list', {}, bearer);
  const tools = body['result']?.['tools'] as { name: string }[] | undefined;
  return { names: tools?.map(({ name }) => name), cache: res.headers.get('cache-control') };
};

describe('tools/list by the scope of the token', () => {
  it.each(['open', 'token'] as const)('listing %s: only what the token may call', async (at) => {
    const url = await start(at);
    const listed = async (scope: string) =>
      (await listOf(url, await issuer.bearer({ scope }))).names;
    expect(await listed('probe:read')).toEqual(ALL.slice(0, 3));
    expect(await listed('probe:write')).toEqual(ALL.slice(0, 4));
    expect(await listed('probe:read other:admin')).toEqual(ALL.slice(0, 3));
    expect(await listed('probe:admin')).toEqual(ALL);
  });

  it('an open listing is whole with no token, or with one that is no token of this part', async () => {
    const url = await start();
    expect(await listOf(url)).toEqual({ names: ALL, cache: 'no-cache, no-transform' });
    expect((await listOf(url, 'Bearer junk')).names).toEqual(ALL);
    expect((await listOf(url, await issuer.bearer({ scope: 'other:read' }))).names).toEqual(ALL);
    const read = await issuer.bearer({ scope: 'probe:read' });
    expect((await listOf(url, read)).cache).toBe('no-store');
  });

  it('is whole on a host with no token check', async () => {
    expect((await listOf(await start('open', false), 'Bearer junk')).names).toEqual(ALL);
  });

  it('a call of a tool that is off the list is the 403 as before', async () => {
    const read = await issuer.bearer({ scope: 'probe:read' });
    const url = await start();
    const call = { name: 'probe_write', arguments: {} };
    const { res, body } = await rpc(url, 'tools/call', call, read);
    expect([res.status, body['error']]).toMatchObject([403, { message: 'Needs probe:write' }]);
    const rows = ['tools/list', 'tools/call'].map((method, id) => ({
      jsonrpc: '2.0',
      id,
      method,
      params: method === 'tools/call' ? { ...call, name: 'probe_read' } : {},
    }));
    expect((await postMcp(url, JSON.stringify(rows), read)).res.status).toBe(200);
  });

  it('a list with no tool left is empty, not an error', async () => {
    const options = optionsOf('open', true);
    const tools = options.tools.filter(({ name }) => name === 'admin');
    served = await serveApp(createMcpApp({ ...options, tools }));
    const read = await issuer.bearer({ scope: 'probe:read' });
    expect((await listOf(served.url, read)).names).toEqual([]);
  });

  it('a connector list that is cut is never a public cache', async () => {
    const { connector, connectors } = createToolRegistry();
    connector('search', { ...spec, scope: 'public' }, () => ({}));
    connector('save', { ...spec, scope: 'write' }, () => ({}));
    const list = { ttlMs: 1000, cacheScope: 'public' as const };
    const options = { ...optionsOf('open', true), connectorInfo: { name: 'a', cache: { list } } };
    const mount = (app: Express) => mountWithConnector(app, options, connectors);
    served = await serveApp(createPartApp({ ...options, part: 'mcp', mount }));
    const ask = async (authorization?: string) => {
      const res = await fetch(`${served?.url}/connector`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(authorization && { authorization }),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      return res.text();
    };
    const whole = await ask();
    expect(whole).toContain('"save"');
    expect(whole).toContain('"cacheScope":"public"');
    const cut = await ask(await issuer.bearer({ scope: 'probe:read' }));
    expect(cut).toContain('"search"');
    expect(cut).not.toContain('"save"');
    expect(cut).not.toContain('"cacheScope":"public"');
  });
});
