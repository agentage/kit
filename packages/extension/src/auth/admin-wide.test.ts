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
import { createTokenCheck, remoteKeys } from './verify-token.js';

const BUILD = { commit: '0'.repeat(40), buildTime: '2026-12-13T10:00:00Z' };
const PKG = { ...API_MANIFEST, agentage: { id: 'probe', parts: { api: true, mcp: true } } };
const KINDS = ['public', 'optional', 'read', 'write', 'admin'] as const;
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

// An exchange token as auth mints it for the admin app; each test changes one claim.
const exchange = async (claims: Record<string, unknown> = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  const base = { iss: issuer.url, aud: AUDIENCE, sub: 'usr_admin', scope: 'admin', iat };
  const jwt = await new SignJWT({ ...base, exp: iat + 300, jti: 'xt_1', via: 'session', ...claims })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: issuer.keys.kid })
    .sign(issuer.keys.privateKey as never);
  return `Bearer aga_${jwt}`;
};

const api = async () => {
  const ctx = { ...createTestContext(), auth: { caller: callerOf } };
  const create = ({ route }: ApiContext) => {
    for (const scope of KINDS) route('get', `/${scope}`, { summary: scope, scope }, () => 1);
    route('get', '/own', { summary: 'own', scope: 'admin', admin: 'own' }, () => 1);
    route('get', '/both/{x}', { summary: 'a', scope: 'admin' }, () => 1);
    route('get', '/both/me', { summary: 'r' }, () => 1);
  };
  const mounted = await mountApi(ctx, create);
  const openapi = generatedOpenapi(PKG, mounted.routes);
  const { log, lines } = recordedLog();
  const options = { pkg: PKG, build: BUILD, log, router: mounted.router, openapi };
  served = await serveApp(createApiApp({ ...options, routes: mounted.routes, tokenCheck: check }));
  return { url: served.url, lines };
};

const status = async (url: string, authorization: string) =>
  (await fetch(url, { headers: { authorization } })).status;

const mcp = async () => {
  const { tool, tools } = createToolRegistry();
  const spec = { input: z.object({}) };
  for (const scope of ['public', 'read', 'write', 'admin'] as const)
    tool(scope, { description: scope, scope, ...spec }, () => ({}));
  tool('own', { description: 'own', scope: 'admin', admin: 'own', ...spec }, () => ({}));
  const { log, lines } = recordedLog();
  const app = createMcpApp({
    pkg: PKG,
    build: BUILD,
    log,
    tools,
    listing: 'open',
    tokenCheck: check,
  });
  served = await serveApp(app);
  return { url: served.url, lines };
};

const callOf = (name: string, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name: `probe_${name}`, arguments: {} },
});

const rpc = async (url: string, authorization: string, body: unknown) =>
  (
    await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { ...MCP_HEADERS, authorization },
      body: JSON.stringify(body),
    })
  ).status;

describe('the plain admin scope of an exchange token', () => {
  it('opens only admin routes that are not own; per-user routes stay closed', async () => {
    const { url } = await api();
    const bearer = await exchange();
    const got = Object.fromEntries(
      await Promise.all(
        [...KINDS, 'own'].map(async (k) => [k, await status(`${url}/api/probe/${k}`, bearer)])
      )
    );
    expect(got).toEqual({
      public: 200,
      optional: 403,
      read: 403,
      write: 403,
      admin: 200,
      own: 403,
    });
    // Express may run /both/{x} for /both/me: every matching operation must be admin.
    expect(await status(`${url}/api/probe/both/me`, bearer)).toBe(403);
    expect(await status(`${url}/api/probe/both/1`, bearer)).toBe(200);
    expect(await status(`${url}/api/probe/caller`, bearer)).toBe(403);
  });

  it('refuses a token that is not a short session exchange token', async () => {
    const { url } = await api();
    const iat = Math.floor(Date.now() / 1000);
    for (const claims of [
      { jti: 'tok_1' },
      { jti: undefined },
      { via: 'pat' },
      { via: undefined },
      { iat: undefined },
      { iat, exp: iat + 301 },
    ])
      expect(
        await status(`${url}/api/probe/admin`, await exchange(claims)),
        JSON.stringify(claims)
      ).toBe(403);
    // Plain admin beside {id}:read on a token that is no exchange token: refused, fail closed.
    const mixed = await exchange({ scope: 'admin probe:read', jti: 'tok_1' });
    expect(await status(`${url}/api/probe/read`, mixed)).toBe(403);
    const bound = await exchange({ scope: 'admin probe:read' });
    expect(await status(`${url}/api/probe/read`, bound)).toBe(200);
  });

  it('leaves {id}:admin as it was: every route, own too', async () => {
    const { url } = await api();
    const bearer = await issuer.bearer({ scope: 'probe:admin' });
    for (const k of [...KINDS, 'own'])
      expect(await status(`${url}/api/probe/${k}`, bearer)).toBe(200);
  });

  it('keeps scopes as sent, adds azp, and logs admin, azp and jti on the row', async () => {
    const { url, lines } = await api();
    const bearer = await exchange({ azp: 'market' });
    expect(await check(bearer, 'admin', undefined, true)).toEqual({
      sub: 'usr_admin',
      scopes: ['admin'],
      azp: 'market',
    });
    await status(`${url}/api/probe/admin`, bearer);
    await vi.waitFor(() =>
      expect(lines.some((l) => l['http.route'] === '/api/probe/admin')).toBe(true)
    );
    const row = lines.find((l) => l['http.route'] === '/api/probe/admin');
    expect(row).toMatchObject({
      'agentage.admin': 'wide',
      'agentage.azp': 'market',
      'agentage.jti': 'xt_1',
    });
    expect(JSON.stringify(lines)).not.toContain(bearer.slice(11, 40));
    await status(`${url}/api/probe/public`, await issuer.bearer({ scope: 'probe:admin' }));
    expect(lines.filter((l) => l['agentage.admin'] !== undefined)).toHaveLength(1);
  });

  it('opens only admin tools that are not own, and only in a batch of such calls', async () => {
    const { url, lines } = await mcp();
    const bearer = await exchange({ azp: 'market' });
    const got: Record<string, number> = {};
    for (const name of ['public', 'read', 'write', 'admin', 'own'])
      got[name] = await rpc(url, bearer, callOf(name));
    expect(got).toEqual({ public: 200, read: 403, write: 403, admin: 200, own: 403 });
    expect(await rpc(url, bearer, [callOf('admin'), callOf('read', 2)])).toBe(403);
    expect(lines.find((l) => l['gen_ai.tool.name'] === 'probe_admin')).toMatchObject({
      'agentage.admin': 'wide',
      'agentage.azp': 'market',
      'agentage.jti': 'xt_1',
    });
  });
});

describe("admin: 'own'", () => {
  it('is written to the contract only where set, and only on an admin route or tool', async () => {
    const ctx = createTestContext();
    const mounted = await mountApi(ctx, ({ route }: ApiContext) => {
      route('get', '/a', { summary: 'a', scope: 'admin', admin: 'own' }, () => 1);
      route('get', '/b', { summary: 'b', scope: 'admin' }, () => 1);
    });
    const paths = generatedOpenapi(PKG, mounted.routes)['paths'] as Record<
      string,
      Record<string, object>
    >;
    expect(paths['/api/probe/a']?.['get']).toMatchObject({ 'x-agentage-admin': 'own' });
    expect(paths['/api/probe/b']?.['get']).not.toHaveProperty('x-agentage-admin');
    const bad = ({ route }: ApiContext) =>
      route('get', '/c', { summary: 'c', admin: 'own' }, () => 1);
    await expect(mountApi(ctx, bad)).rejects.toThrow(
      "admin: 'own' only, and only with scope admin"
    );
    const { tool } = createToolRegistry();
    expect(() =>
      tool('x', { description: 'x', input: z.object({}), admin: 'own' }, () => ({}))
    ).toThrow("tool x admin: 'own' only");
  });
});
