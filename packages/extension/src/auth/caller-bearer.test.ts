import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { type ApiContext } from '../api/routes.js';
import { createTestContext } from '../context/test-context.js';
import { createMcpApp } from '../mcp/mcp-app.js';
import { createToolRegistry } from '../mcp/tools.js';
import { recordedLog, serveApp } from '../test-support/http.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { startTestServer } from '../testing/test-server.js';
import { currentBearer, currentCaller, runAsCaller } from './caller-scope.js';
import { type Caller, type TokenCheck } from './token-check.js';

const TOKEN = 'aga_secret.token.value';
const A: Caller = { sub: 'usr_a', scopes: ['test:read'] };
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
};
const auth = (value: string) => ({ headers: { authorization: value } });

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('currentBearer', () => {
  it('none outside a request, none for an anonymous run, the token for a caller', async () => {
    expect(currentBearer()).toBeUndefined();
    const seen = await runAsCaller(
      A,
      async () => {
        await sleep(1);
        return [currentBearer(), runAsCaller(null, currentBearer, `Bearer ${TOKEN}`)];
      },
      `Bearer ${TOKEN}`
    );
    expect(seen).toEqual([TOKEN, undefined]);
  });
});

describe('the kit runs handlers with the bearer of the request', () => {
  it('an api route handler sees the bearer, with no header it sees none', async () => {
    const create = ({ route }: ApiContext) => {
      route('get', '/b', { summary: 'B' }, async () => {
        await sleep(1);
        return currentBearer() ?? null;
      });
    };
    const server = await startTestServer({ create, caller: A });
    closers.push(() => server.close());
    const sent = await server.fetch('/api/test/b', auth(`Bearer ${TOKEN}`));
    expect(await sent.json()).toEqual({ success: true, data: TOKEN });
    const none = await server.fetch('/api/test/b');
    expect(await none.json()).toEqual({ success: true, data: null });
  });

  it('an anonymous call sees no bearer', async () => {
    const create = ({ route }: ApiContext) => {
      route('get', '/open', { summary: 'Open', scope: 'public' }, () => currentBearer() ?? null);
    };
    const server = await startTestServer({ create, caller: null });
    closers.push(() => server.close());
    const res = await server.fetch('/api/test/open', auth(`Bearer ${TOKEN}`));
    expect(await res.json()).toEqual({ success: true, data: null });
  });

  it('a returned router handler sees the bearer', async () => {
    const create = () => {
      const router = Router();
      router.get('/b', (_req, res) => void res.json({ bearer: currentBearer() ?? null }));
      return router;
    };
    const server = await startTestServer({ create, caller: A });
    closers.push(() => server.close());
    const res = await server.fetch('/api/test/b', auth(`Bearer ${TOKEN}`));
    expect(await res.json()).toEqual({ bearer: TOKEN });
  });

  it('the files owner check and handler see the bearer, also from Basic', async () => {
    const seen: (string | undefined)[] = [];
    const create = (ctx: ApiContext) =>
      ctx.files(
        async (_req: Request, res: Response) => {
          seen.push(currentBearer());
          res.json(1);
        },
        { owner: () => !seen.push(currentBearer()) || true }
      );
    const server = await startTestServer({ create, caller: A });
    closers.push(() => server.close());
    const path = '/files/test/u/default.git/info/refs?service=git-upload-pack';
    await server.fetch(path, auth(`Bearer ${TOKEN}`));
    const basic = Buffer.from(`x:${TOKEN}`).toString('base64');
    await server.fetch(path, auth(`Basic ${basic}`));
    expect(seen).toEqual([TOKEN, TOKEN, TOKEN, TOKEN]);
  });

  it('an mcp tool and the instructions function see the bearer', async () => {
    const byBearer: TokenCheck = async () => ({ sub: 'usr_m', scopes: ['memory:read'] });
    const { tool, tools } = createToolRegistry();
    const output = z.object({ bearer: z.string().nullable() });
    tool('who', { description: 'Who', input: z.object({}), output }, async () => ({
      bearer: currentBearer() ?? null,
    }));
    const pkg = { ...API_MANIFEST, agentage: { id: 'memory', parts: { mcp: true } } };
    const build = { commit: '0'.repeat(40), buildTime: '2026-12-05T00:00:00Z' };
    const instructions = () => `bearer ${currentBearer()}`;
    const base = { pkg, build, log: recordedLog().log, listing: 'open' as const };
    const app = createMcpApp({ ...base, tools, instructions, tokenCheck: byBearer });
    const served = await serveApp(app);
    closers.push(async () => served.close());
    const headers = { ...MCP_HEADERS, authorization: `Bearer ${TOKEN}` };
    const post = async (method: string, params: object) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
      return (await fetch(`${served.url}/mcp`, { method: 'POST', headers, body })).text();
    };
    const info = {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    };
    expect(await post('initialize', info)).toContain(`bearer ${TOKEN}`);
    expect(await post('tools/call', { name: 'memory_who', arguments: {} })).toContain(TOKEN);
  });

  it('the log of a failing handler does not hold the token', async () => {
    const ctx = createTestContext();
    const create = ({ route }: ApiContext) => {
      route('get', '/boom', { summary: 'Boom' }, () => {
        throw new Error(`failed for ${currentCaller()?.sub}`);
      });
    };
    const server = await startTestServer({ create, ctx, caller: A });
    closers.push(() => server.close());
    const res = await server.fetch('/api/test/boom', auth(`Bearer ${TOKEN}`));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(TOKEN);
    expect(ctx.logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(ctx.logs)).not.toContain(TOKEN);
  });
});
