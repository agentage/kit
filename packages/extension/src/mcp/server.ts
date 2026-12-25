import { McpServer, type AuthInfo, type McpRequestContext } from '@modelcontextprotocol/server';
import { agcidOf } from '../agcid/agcid.js';
import { runAsCaller } from '../auth/caller-scope.js';
import { isWide, wideFieldsOf, type Caller } from '../auth/token-check.js';
import { grants } from '../auth/verify-token.js';
import { currentAgcid } from '../agcid/current.js';
import { fail, isFailure, type Failure } from '../envelope/envelope.js';
import { type Log } from '../log/log.js';
import { hinted, hintedList, type CacheHint, type ConnectorInfo } from './connector-info.js';
import {
  isToolResult,
  nameOf,
  type Instructions,
  type ToolEntry,
  type ToolResult,
} from './tools.js';

interface ServerIdentity {
  id: string;
  version: string;
  bare?: boolean;
  info?: ConnectorInfo | undefined;
}

const text = (value: string) => [{ type: 'text' as const, text: value }];

// A failed tool: isError, else INTERNAL; with an output schema also the REST error shape and an agcid.
const errorResult = (entry: ToolEntry, err: unknown, log: Log, tool: string) => {
  const failure: Failure = isFailure(err) ? err : fail('INTERNAL', 'Internal error');
  if (failure.status >= 500) log.error(err, tool);
  const content = text(failure.message);
  if (!entry.spec.output) return { isError: true, content };
  const error = { code: failure.code, message: failure.message, agcid: agcidOf(currentAgcid()) };
  return { isError: true, content, structuredContent: { error } };
};

// The kit, not the SDK, refuses bad arguments (C7): the SDK lists the schema, passes all through.
const listedOnly = (input: ToolEntry['spec']['input']) => ({
  '~standard': { ...input['~standard'], validate: (value: unknown) => ({ value }) },
});

const argsOf = (entry: ToolEntry, args: Record<string, unknown>) => {
  const parsed = entry.spec.input.safeParse(args);
  if (parsed.success) return parsed.data;
  const fields = new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '(root)'));
  throw fail('VALIDATION_ERROR', `Invalid arguments: ${[...fields].join(', ')}`);
};

// The tool's own text; its structured part still meets the output schema.
const ownResultOf = (entry: ToolEntry, { content, isError, structuredContent }: ToolResult) => {
  if (isError) return { isError, content };
  if (!entry.spec.output) return { content };
  const output = entry.spec.output.parse(structuredContent);
  return { content, structuredContent: output as Record<string, unknown> };
};

// No output schema: the answer is text only, as a client of a tool with no outputSchema expects.
const resultOf = (entry: ToolEntry, value: unknown) => {
  if (isToolResult(value)) return ownResultOf(entry, value);
  if (!entry.spec.output) return { content: text(JSON.stringify(value ?? null)) };
  const output = entry.spec.output.parse(value);
  return {
    content: text(JSON.stringify(output)),
    structuredContent: output as Record<string, unknown>,
  };
};

const callback =
  (
    entry: ToolEntry,
    log: Log,
    tool: string,
    caller: Caller | null,
    authorization?: string,
    hint?: CacheHint
  ) =>
  async (args: Record<string, unknown>) => {
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    try {
      const answer = await runAsCaller(
        caller,
        () => entry.handler(argsOf(entry, args), caller),
        authorization
      );
      const result = resultOf(entry, answer);
      log.mcp({ tool, ms: ms(), ...wideFieldsOf(caller) });
      // A tool error is never kept.
      return 'isError' in result ? result : hinted(result, hint);
    } catch (err) {
      // A 4xx is a rejection, not a failure: the row stays info.
      const error = isFailure(err) && err.status < 500 ? {} : { error: err };
      log.mcp({ tool, ms: ms(), ...error, ...wideFieldsOf(caller) });
      return errorResult(entry, err, log, tool);
    }
  };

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

const authorizationOf = (ctx?: McpRequestContext): string | undefined =>
  ctx?.authInfo?.extra?.['authorization'] as string | undefined;

const callerOf = (ctx?: McpRequestContext): Caller | null =>
  (ctx?.authInfo?.extra?.['caller'] as Caller | undefined) ?? null;

const isOpening = (ctx?: McpRequestContext): boolean => ctx?.authInfo?.extra?.['opening'] === true;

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
  ctx: McpRequestContext | undefined,
  log: Log
) => {
  if (typeof instructions !== 'function') return instructions;
  if (!isOpening(ctx)) return undefined;
  try {
    const caller = callerOf(ctx);
    return await runAsCaller(caller, () => instructions(caller), authorizationOf(ctx));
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
    const caller = callerOf(ctx);
    const { list, result } = identity.info?.cache ?? {};
    const server = new McpServer(implementationOf(identity), {
      instructions: await textOf(instructions, ctx, log),
    });
    const closed = tools.filter(({ spec }) => !mayCall(identity.id, caller, spec));
    const hidden = new Set(closed.map(({ name }) => nameOf(identity.id, name, identity.bare)));
    cutList(server, hidden, list);
    for (const entry of tools) {
      const tool = nameOf(identity.id, entry.name, identity.bare);
      server.registerTool(
        tool,
        configOf(entry.spec),
        callback(entry, log, tool, caller, authorizationOf(ctx), result)
      );
    }
    return server;
  };
