import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { generatedOpenapi } from '../api/openapi-doc.js';
import { type ApiContext } from '../api/routes.js';
import { createTestContext } from '../context/test-context.js';
import { createMcpApp } from '../mcp/mcp-app.js';
import { createToolRegistry } from '../mcp/tools.js';
import { mountApi } from '../server/api-routes.js';
import { createApiApp } from '../server/app.js';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { createRevokedList } from './revoked.js';
import { callerOf, type TokenCheck } from './token-check.js';
import { ACTOR_REFUSED, createTokenCheck, remoteKeys } from './verify-token.js';

const BUILD = { commit: '0'.repeat(40), buildTime: '2026-12-13T10:00:00Z' };
const PKG = { ...API_MANIFEST, agentage: { id: 'probe', parts: { api: true, mcp: true } } };
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
};

let issuer: TestIssuer;
let check: TokenCheck;
let served: Served | undefined;
beforeEach(async () => {
  issuer = await startIssuer();
  const revoked = createRevokedList(issuer.url, recordedLog().log);
  await revoked.refresh();
  const deps = { issuer: issuer.url, audience: AUDIENCE, id: 'probe', origin: ORIGIN, revoked };
  check = createTokenCheck({ ...deps, keys: remoteKeys(issuer.url).keys });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await served?.close();
  await issuer.close();
});

// A 300 s xt_ token of probe:write as auth mints it; via names the door it was minted for.
const token = async (via: string, claims: Record<string, unknown> = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  const base = { iss: issuer.url, aud: AUDIENCE, sub: 'usr_1', scope: 'probe:write', iat };
  const jwt = await new SignJWT({ ...base, exp: iat + 300, jti: 'xt_1', via, ...claims })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: issuer.keys.kid })
    .sign(issuer.keys.privateKey as never);
  return `Bearer aga_${jwt}`;
};
const actor = () => token('actor', { act: { sub: 'ext:probe', run: 'r1' } });

const api = async () => {
  const ctx = { ...createTestContext(), auth: { caller: callerOf } };
  const create = ({ route }: ApiContext) => {
    for (const scope of ['optional', 'read', 'write'] as const)
      route('get', `/${scope}`, { summary: scope, scope }, () => 1);
  };
  const mounted = await mountApi(ctx, create);
  const openapi = generatedOpenapi(PKG, mounted.routes);
  const options = { pkg: PKG, build: BUILD, log: recordedLog().log, router: mounted.router };
  const app = createApiApp({ ...options, openapi, routes: mounted.routes, tokenCheck: check });
  served = await serveApp(app);
  return served.url;
};

describe('an actor token on a part route', () => {
  it('is 403 ACTOR_TOKEN_REFUSED on every api route that reads a token', async () => {
    const url = await api();
    const bearer = await actor();
    for (const scope of ['optional', 'read', 'write']) {
      const res = await fetch(`${url}/api/probe/${scope}`, { headers: { authorization: bearer } });
      expect(res.status, scope).toBe(403);
      expect(await res.json()).toMatchObject({ error: { code: ACTOR_REFUSED } });
    }
  });

  it('an exchanged xt_ token of the session passes as before', async () => {
    const url = await api();
    const bearer = await token('session');
    for (const scope of ['optional', 'read', 'write'])
      expect(
        (await fetch(`${url}/api/probe/${scope}`, { headers: { authorization: bearer } })).status,
        scope
      ).toBe(200);
  });

  it('is refused by the check itself, for any access but public', async () => {
    const bearer = await actor();
    for (const access of ['optional', 'read', 'write', 'admin'] as const)
      await expect(check(bearer, access)).rejects.toMatchObject({
        status: 403,
        code: ACTOR_REFUSED,
      });
    expect(await check(bearer, 'public')).toBeNull();
    expect(await check(await token('session'), 'write')).toMatchObject({ sub: 'usr_1' });
  });

  it('is refused on an mcp tool call', async () => {
    const { tool, tools } = createToolRegistry();
    tool('w', { description: 'w', scope: 'write', input: z.object({}) }, () => ({}));
    const log = recordedLog().log;
    const app = createMcpApp({
      pkg: PKG,
      build: BUILD,
      log,
      tools,
      listing: 'open',
      tokenCheck: check,
    });
    served = await serveApp(app);
    const body = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'probe_w', arguments: {} },
    };
    const call = async (authorization: string) =>
      (
        await fetch(`${served?.url}/mcp`, {
          method: 'POST',
          headers: { ...MCP_HEADERS, authorization },
          body: JSON.stringify(body),
        })
      ).status;
    expect(await call(await actor())).toBe(403);
    expect(await call(await token('session'))).toBe(200);
  });
});
