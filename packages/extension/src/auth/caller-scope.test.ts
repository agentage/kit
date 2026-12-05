import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { type ApiContext } from '../api/routes.js';
import { createMcpApp } from '../mcp/mcp-app.js';
import { createToolRegistry } from '../mcp/tools.js';
import { recordedLog, serveApp } from '../test-support/http.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { startTestServer } from '../testing/test-server.js';
import { currentCaller, runAsCaller } from './caller-scope.js';
import { type Caller, type TokenCheck } from './token-check.js';

const A: Caller = { sub: 'usr_a', scopes: ['test:read'] };
const B: Caller = { sub: 'usr_b', scopes: ['test:read'] };
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
};

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('runAsCaller and currentCaller', () => {
  it('no caller outside a request', () => {
    expect(currentCaller()).toBeUndefined();
  });

  it('holds the caller across awaits and timers', async () => {
    const seen = await runAsCaller(A, async () => {
      await sleep(5);
      await Promise.resolve();
      return new Promise((resolve) => setTimeout(() => resolve(currentCaller()), 1));
    });
    expect(seen).toBe(A);
    expect(currentCaller()).toBeUndefined();
  });

  it('two overlapping requests do not mix', async () => {
    const twice = (caller: Caller, ms: number) =>
      runAsCaller(caller, async () => {
        const first = currentCaller()?.sub;
        await sleep(ms);
        return [first, currentCaller()?.sub];
      });
    expect(await Promise.all([twice(A, 20), twice(B, 5)])).toEqual([
      ['usr_a', 'usr_a'],
      ['usr_b', 'usr_b'],
    ]);
  });

  it('an anonymous run inside a caller has no caller, also after an await', async () => {
    const seen = await runAsCaller(A, () =>
      runAsCaller(null, async () => {
        const first = currentCaller();
        await sleep(2);
        return [first, currentCaller()];
      })
    );
    expect(seen).toEqual([undefined, undefined]);
  });
});

const mcpCall = async (url: string, name: string, bearer: string) => {
  const res = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: { ...MCP_HEADERS, authorization: `Bearer ${bearer}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: {} },
    }),
  });
  const text = await res.text();
  const line = text.split('\n').find((l) => l.startsWith('data:')) ?? `data:${text}`;
  return JSON.parse(line.slice(5)) as unknown;
};

describe('the kit runs handlers as their caller', () => {
  it('an api route handler sees its verified caller, an anonymous one sees none', async () => {
    const create = ({ route }: ApiContext) => {
      route('get', '/me', { summary: 'Me' }, async () => {
        await sleep(1);
        return currentCaller()?.sub ?? null;
      });
      route('get', '/open', { summary: 'Open', scope: 'public' }, () => currentCaller() ?? null);
    };
    const server = await startTestServer({ create, scopes: ['read'] });
    closers.push(() => server.close());
    const me = await server.fetch('/api/test/me');
    expect(await me.json()).toEqual({ success: true, data: 'usr_test' });
    const anonymous = await startTestServer({ create, caller: null });
    closers.push(() => anonymous.close());
    const open = await anonymous.fetch('/api/test/open');
    expect(await open.json()).toEqual({ success: true, data: null });
  });

  it('an mcp tool handler sees its verified caller', async () => {
    const byBearer: TokenCheck = async (authorization) =>
      authorization ? { sub: authorization.slice(7), scopes: ['memory:read'] } : null;
    const { tool, tools } = createToolRegistry();
    const output = z.object({ sub: z.string().nullable() });
    tool('who', { description: 'Who', input: z.object({}), output }, async () => {
      await sleep(1);
      return { sub: currentCaller()?.sub ?? null };
    });
    const pkg = { ...API_MANIFEST, agentage: { id: 'memory', parts: { mcp: true } } };
    const build = { commit: '0'.repeat(40), buildTime: '2026-12-05T00:00:00Z' };
    const log = recordedLog().log;
    const options = { pkg, build, log, tools, listing: 'open' as const, tokenCheck: byBearer };
    const served = await serveApp(createMcpApp(options));
    closers.push(async () => served.close());
    expect(await mcpCall(served.url, 'memory_who', 'usr_m')).toMatchObject({
      result: { structuredContent: { sub: 'usr_m' } },
    });
  });

  it('a returned router handler sees its verified caller', async () => {
    const create = () => {
      const router = Router();
      router.get('/who', async (_req, res) => {
        await sleep(1);
        res.json({ sub: currentCaller()?.sub ?? null });
      });
      return router;
    };
    const server = await startTestServer({ create, caller: A });
    closers.push(() => server.close());
    const res = await server.fetch('/api/test/who');
    expect(await res.json()).toEqual({ sub: 'usr_a' });
  });

  it('the files owner check and the files handler see their verified caller', async () => {
    const seen: (string | undefined)[] = [];
    const create = (ctx: ApiContext) =>
      ctx.files(
        async (_req: Request, res: Response) => {
          await sleep(1);
          seen.push(currentCaller()?.sub);
          res.json(1);
        },
        {
          owner: () => {
            seen.push(currentCaller()?.sub);
            return currentCaller()?.sub === 'usr_a';
          },
        }
      );
    const server = await startTestServer({ create, caller: A });
    closers.push(() => server.close());
    const res = await server.fetch('/files/test/u/default.git/info/refs?service=git-upload-pack');
    expect(res.status).toBe(200);
    expect(seen).toEqual(['usr_a', 'usr_a']);
    const other = await startTestServer({ create, caller: B });
    closers.push(() => other.close());
    const denied = await other.fetch('/files/test/u/default.git/info/refs?service=git-upload-pack');
    expect(denied.status).toBe(403);
  });

  it('the mcp instructions function sees its verified caller', async () => {
    const byBearer: TokenCheck = async (authorization) =>
      authorization ? { sub: authorization.slice(7), scopes: ['memory:read'] } : null;
    const pkg = { ...API_MANIFEST, agentage: { id: 'memory', parts: { mcp: true } } };
    const build = { commit: '0'.repeat(40), buildTime: '2026-12-05T00:00:00Z' };
    const instructions = async () => {
      await sleep(1);
      return `for ${currentCaller()?.sub ?? 'nobody'}`;
    };
    const options = {
      pkg,
      build,
      log: recordedLog().log,
      tools: [],
      listing: 'open' as const,
    };
    const served = await serveApp(createMcpApp({ ...options, instructions, tokenCheck: byBearer }));
    closers.push(async () => served.close());
    const params = {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params });
    const headers = { ...MCP_HEADERS, authorization: 'Bearer usr_m' };
    const res = await fetch(`${served.url}/mcp`, { method: 'POST', headers, body });
    expect(await res.text()).toContain('for usr_m');
  });
});
