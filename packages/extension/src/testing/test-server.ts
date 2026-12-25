import { type AddressInfo } from 'node:net';
import { type Express } from 'express';
import { generatedOpenapi } from '../api/openapi-doc.js';
import { type ApiContext } from '../api/routes.js';
import { callerOf, scopeOf, type Caller, type VERBS } from '../auth/token-check.js';
import { type PartContext } from '../context/context.js';
import { createTestContext } from '../context/test-context.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { mountWithConnector } from '../mcp/connector.js';
import { callTool } from '../mcp/snapshot.js';
import { createToolRegistry, prefixed, type McpContext } from '../mcp/tools.js';
import { mountApi } from '../server/api-routes.js';
import { createApiApp, createPartApp } from '../server/app.js';
import { type ApiCreate } from '../server/part.types.js';
import { listen } from '../server/serve.js';
import { KIT_VERSION } from '../tool/kit-version.js';
import { callerCheck } from './test-caller.js';

export type TestVerb = (typeof VERBS)[number];

export interface TestServerOptions<C extends PartContext> {
  create: ApiCreate<C & ApiContext>;
  ctx?: C;
  // Every request as this caller (null: anonymous), each route checked for its access.
  caller?: Caller | null;
  // Checked as usr_test holding <id>:<verb> for each verb ([]: none); not with caller.
  scopes?: readonly TestVerb[];
}

export interface TestMcpOptions {
  create: (ctx: McpContext) => unknown;
  ctx?: PartContext;
}

export interface TestServer {
  url: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
}

export interface TestMcp extends TestServer {
  // A tool by the name it registered, args as given: what it answers in structuredContent.
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}

const TEST_BUILD = { commit: '0'.repeat(40), buildTime: '2026-01-01T00:00:00Z' };

const testPackage = (
  ctx: PartContext,
  parts: ExtensionPackage['agentage']['parts']
): ExtensionPackage => ({
  name: `@agentage/extension-${ctx.extension.id}`,
  version: ctx.extension.version,
  engines: { agentage: KIT_VERSION },
  agentage: { id: ctx.extension.id, parts },
});

export const startOn = async (app: Express): Promise<TestServer> => {
  const server = await listen(app, 0, '127.0.0.1');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    fetch: (path, init) => fetch(`${url}${path}`, init),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};

// undefined: no check at all (the context's default caller); null: anonymous.
const checkedCaller = (
  id: string,
  { caller, scopes }: Pick<TestServerOptions<PartContext>, 'caller' | 'scopes'>
): Caller | null | undefined => {
  if (scopes && caller !== undefined)
    throw new Error('startTestServer: caller or scopes, not both');
  return scopes ? { sub: 'usr_test', scopes: scopes.map((verb) => scopeOf(id, verb)) } : caller;
};

// Runs an api part's create(ctx) inside the kit's real app on 127.0.0.1, port chosen by the OS.
export const startTestServer = async <C extends PartContext = PartContext>(
  options: TestServerOptions<C>
): Promise<TestServer> => {
  const given = options.ctx ?? (createTestContext() as unknown as C);
  const caller = checkedCaller(given.extension.id, options);
  const ctx = caller !== undefined ? { ...given, auth: { caller: callerOf } } : given;
  const mounted = await mountApi(ctx, (api) => options.create({ ...ctx, ...api }));
  const pkg = testPackage(ctx, { api: true });
  const guard = caller !== undefined && {
    tokenCheck: callerCheck(ctx.extension.id, caller),
    openapi: generatedOpenapi(pkg, mounted.routes),
  };
  const { documents: wellKnown, files, rootRoutes } = mounted;
  const base = { pkg, build: TEST_BUILD, log: ctx.log, wellKnown, files, rootRoutes };
  return startOn(
    createApiApp({ ...base, router: mounted.router, routes: mounted.routes, ...guard })
  );
};

// Runs an mcp part's create(ctx) inside the kit's real /mcp app: tools named {id}_{name}; connector tools at /connector.
export const startTestMcp = async (options: TestMcpOptions): Promise<TestMcp> => {
  const ctx = options.ctx ?? createTestContext();
  const registry = createToolRegistry();
  const { tool, instructions, connector, connectorInfo } = registry;
  await options.create({ ...ctx, tool, instructions, connector, connectorInfo });
  const pkg = testPackage(ctx, { mcp: true });
  const base = { pkg, build: TEST_BUILD, log: ctx.log, tools: registry.tools };
  const mcp = { ...base, listing: 'open' as const, ...registry.served };
  const mount = (app: Express) => mountWithConnector(app, mcp, registry.connectors);
  const app = createPartApp({ ...mcp, part: 'mcp', mount });
  const server = await startOn(app);
  const call = (name: string, args = {}) =>
    callTool(`${server.url}/mcp`, prefixed(ctx.extension.id, name), args);
  return { ...server, call };
};
