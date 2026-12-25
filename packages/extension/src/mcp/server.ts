import { McpServer, type AuthInfo, type McpRequestContext } from '@modelcontextprotocol/server';
import { runAsCaller } from '../auth/caller-scope.js';
import { isWide, type Caller } from '../auth/token-check.js';
import { grants } from '../auth/verify-token.js';
import { type Log } from '../log/log.js';
import { hintedList, type CacheHint, type ConnectorInfo } from './connector-info.js';
import { callback } from './tool-call.js';
import { nameOf, type Instructions, type ToolEntry } from './tools.js';

interface ServerIdentity {
  id: string;
  version: string;
  bare?: boolean;
  info?: ConnectorInfo | undefined;
}

// The kit, not the SDK, refuses bad arguments (C7): the SDK lists the schema, passes all through.
const listedOnly = (input: ToolEntry['spec']['input']) => ({
  '~standard': { ...input['~standard'], validate: (value: unknown) => ({ value }) },
});

// The caller the guard checked rides in authInfo, the SDK's own path to a per-request server.
export const authInfoOf = (
  caller: Caller | null,
  opening: boolean,
  authorization?: string
): AuthInfo => ({
  token: '',
  clientId: caller?.sub ?? '',
  scopes: [...(caller?.scopes ?? [])],
  extra: { caller, opening, authorization },
});

interface Extra {
  caller?: Caller | null;
  opening?: boolean;
  authorization?: string | undefined;
}

const extraOf = (ctx?: McpRequestContext): Extra => ctx?.authInfo?.extra ?? {};

// Unset fields stay off the listing, so a tool that sets none lists as before.
const configOf = (spec: ToolEntry['spec']) => ({
  description: spec.description,
  inputSchema: listedOnly(spec.input),
  ...(spec.output && { outputSchema: spec.output }),
  ...(spec.title !== undefined && { title: spec.title }),
  ...(spec.annotations && { annotations: spec.annotations }),
});

// A function runs only for the opening message; its failure is logged and the opening has no text.
const textOf = async (
  instructions: Instructions | undefined,
  { caller = null, opening, authorization }: Extra,
  log: Log
) => {
  if (typeof instructions !== 'function') return instructions;
  if (!opening) return undefined;
  try {
    return await runAsCaller(caller, () => instructions(caller), authorization);
  } catch (err) {
    log.error(err, 'instructions');
    return undefined;
  }
};

interface ToolList {
  tools: { name: string }[];
}

// The SDK builds tools/list itself, and hints only the 2026 era: each era is changed here.
const changeList = (server: McpServer, change: (list: ToolList) => object) => {
  type Set = (method: string, handler: (...args: unknown[]) => unknown) => void;
  const inner = server.server as unknown as { setRequestHandler: Set };
  const set = inner.setRequestHandler.bind(inner);
  inner.setRequestHandler = (method, handler) =>
    set(
      method,
      method === 'tools/list'
        ? async (...args) => change((await handler(...args)) as ToolList)
        : handler
    );
};

const implementationOf = ({ id, version, info }: ServerIdentity) => ({
  name: info?.name ?? `agentage-${id}`,
  version,
  ...(info?.title && { title: info.title }),
  ...(info?.websiteUrl && { websiteUrl: info.websiteUrl }),
});

// The rule of the guard for a tools/call. No caller (no token, or no token check): every tool.
const mayCall = (id: string, caller: Caller | null, { scope = 'read' }: ToolEntry['spec']) =>
  !caller || isWide(caller) || scope === 'public' || grants(caller.scopes.join(' '), id, scope);

// A tool the caller may not call is off the list only: a call of it is refused before, by the guard.
const cutList = (server: McpServer, hidden: ReadonlySet<string>, hint?: CacheHint) => {
  if (hidden.size === 0 && !hint) return;
  const own = hint && hidden.size > 0 ? { ...hint, cacheScope: 'private' as const } : hint;
  changeList(server, (list) => {
    const cut = { ...list, tools: list.tools.filter(({ name }) => !hidden.has(name)) };
    return own ? hintedList(cut, own) : cut;
  });
};

// One fresh server per request (stateless); serverInfo agentage-{id} at the package version.
export const serverFactory =
  (identity: ServerIdentity, tools: ToolEntry[], log: Log, instructions?: Instructions) =>
  async (ctx?: McpRequestContext) => {
    const extra = extraOf(ctx);
    const { caller = null, authorization } = extra;
    const { list, result } = identity.info?.cache ?? {};
    const server = new McpServer(implementationOf(identity), {
      instructions: await textOf(instructions, extra, log),
    });
    const named = tools.map((entry) => ({
      entry,
      tool: nameOf(identity.id, entry.name, identity.bare),
    }));
    const closed = named.filter(({ entry }) => !mayCall(identity.id, caller, entry.spec));
    cutList(server, new Set(closed.map(({ tool }) => tool)), list);
    for (const { entry, tool } of named)
      server.registerTool(
        tool,
        configOf(entry.spec),
        callback(entry, log, tool, caller, authorization, result)
      );
    return server;
  };
