import {
  createMcpHandler,
  isLegacyRequest,
  ProtocolError,
  ProtocolErrorCode,
  readRequestBody,
  Server,
  type JSONRPCRequest,
  type ServerContext,
} from '@modelcontextprotocol/server';
import { type Log, messageOf } from '../log/log.js';
import {
  BODY_TOO_LARGE,
  callsIn,
  isOpening,
  isOverBatch,
  MCP_CORS,
  METHOD_NOT_ALLOWED,
  PARSE_ERROR,
  parsed,
  TOO_MANY_CALLS,
} from './mcp-http.js';

// A tool as its part listed it: every field passes unchanged.
export interface GatewayListedTool {
  name: string;
  [field: string]: unknown;
}

// The result of a tools/call as the part gave it.
export type GatewayToolResult = Record<string, unknown>;

export interface GatewayHandlerOptions {
  info: { name: string; version: string };
  // Gets the refused requests (warn) and what a callback threw (error).
  log: Log;
  // The callbacks get the request for its headers and signal; its body is read already.
  // Only for an opening message; undefined: none. A throw opens the server with none.
  instructions?: (request: Request) => Promise<string | undefined>;
  list: (request: Request) => Promise<readonly GatewayListedTool[]>;
  // undefined: no such tool.
  call: (
    request: Request,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ) => Promise<GatewayToolResult | undefined>;
}

const BODY_BYTES = 1024 * 1024;
// Of a tool name of a client, in a log line and in an answer.
const NAME_CHARS = 64;
const LISTEN = 'subscriptions/listen';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': (MCP_CORS.exposedHeaders as string[]).join(','),
};

const preflight = (): Response =>
  new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': MCP_CORS.allowedHeaders.join(','),
    },
  });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const methodNotFound = () =>
  new ProtocolError(ProtocolErrorCode.MethodNotFound, 'Method not found');

const invalidParams = (text: string) => new ProtocolError(ProtocolErrorCode.InvalidParams, text);

const callParams = ({ params }: JSONRPCRequest) => {
  const { name, arguments: args = {} } = (params ?? {}) as Record<string, unknown>;
  if (typeof name === 'string' && isObject(args)) return { name, args };
  throw invalidParams('Invalid tools/call request');
};

const listTools = async ({ list, log }: GatewayHandlerOptions, request: Request) => {
  try {
    return { tools: [...(await list(request))] as { name: string; inputSchema: never }[] };
  } catch (err) {
    if (!request.signal.aborted) log.error(err, 'tools/list');
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error');
  }
};

// A failed call answers as a failed tool of a part does.
const callTool = async (
  { call, log }: GatewayHandlerOptions,
  request: Request,
  { name, args }: ReturnType<typeof callParams>,
  signal: AbortSignal
): Promise<GatewayToolResult> => {
  let result: GatewayToolResult | undefined;
  try {
    result = await call(request, name, args, signal);
  } catch (err) {
    if (!signal.aborted) log.error(err, name.slice(0, NAME_CHARS));
    return { isError: true, content: [{ type: 'text', text: 'Internal error' }] };
  }
  if (result) return result;
  throw invalidParams(`Tool ${name.slice(0, NAME_CHARS)} not found`);
};

const textOf = async ({ instructions, log }: GatewayHandlerOptions, request: Request) => {
  try {
    return await instructions?.(request);
  } catch (err) {
    if (!request.signal.aborted) log.error(err, 'instructions');
    return undefined;
  }
};

// The SDK answers params that fail its schema with -32603 and the text of the validator.
// The callbacks throw a ProtocolError only, so any other error is a refusal of the params.
class GatewayServer extends Server {
  protected override _wrapHandler(...[method, handler]: Parameters<Server['_wrapHandler']>) {
    const inner = super._wrapHandler(method, handler);
    return async (...args: Parameters<typeof inner>) => {
      try {
        return await inner(...args);
      } catch (err) {
        throw err instanceof ProtocolError ? err : invalidParams(`Invalid params for ${method}`);
      }
    };
  }
}

const serverOf = (
  options: GatewayHandlerOptions,
  request: Request,
  { calls, instructions }: { calls: boolean; instructions: string | undefined }
): Server => {
  const server = new GatewayServer(options.info, {
    capabilities: { tools: {} },
    ...(instructions !== undefined && { instructions }),
    cacheHints: { 'tools/list': { ttlMs: 0, cacheScope: 'private' } },
  });
  server.setRequestHandler('tools/list', () => listTools(options, request));
  // A registered tools/call handler gets its result parsed, which drops fields the SDK does not know.
  // Only for a call: with a fallback, the SDK answers an unknown method of 2026 with 200, not 404.
  if (calls)
    server.fallbackRequestHandler = async (message: JSONRPCRequest, ctx: ServerContext) => {
      if (message.method !== 'tools/call') throw methodNotFound();
      // The 2025 leg of the SDK does not see a signal that aborted before it started.
      const signal = AbortSignal.any([ctx.mcpReq.signal, request.signal]);
      return callTool(options, request, callParams(message), signal);
    };
  return server;
};

// The SDK holds a subscription stream open by itself; the gateway keeps no state.
const refuseListen = ({ id = null }: Record<string, unknown>): Response => {
  const { code, message } = methodNotFound();
  return Response.json({ jsonrpc: '2.0', id, error: { code, message } }, { status: 404 });
};

const readBody = async (log: Log, request: Request) => {
  try {
    return await readRequestBody(request, BODY_BYTES);
  } catch (err) {
    log.warn('mcp request body not read', { reason: messageOf(err) });
    return { tooLarge: false as const, text: '' };
  }
};

const serve = async (options: GatewayHandlerOptions, request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST')
    return Response.json(METHOD_NOT_ALLOWED, { status: 405, headers: { Allow: 'POST' } });
  const read = await readBody(options.log, request);
  if (read.tooLarge) return Response.json(BODY_TOO_LARGE, { status: 413 });
  const body = parsed(read.text);
  if (body === undefined) return Response.json(PARSE_ERROR, { status: 400 });
  if (isObject(body) && body['method'] === LISTEN && !(await isLegacyRequest(request, body)))
    return refuseListen(body);
  if (isOverBatch(body)) return Response.json(TOO_MANY_CALLS, { status: 400 });
  const instructions = isOpening(body) ? await textOf(options, request) : undefined;
  const calls = callsIn(body) > 0;
  const handler = createMcpHandler(() => serverOf(options, request, { calls, instructions }), {
    legacy: 'stateless',
    onerror: (err) => options.log.warn('mcp request refused', { reason: err.message }),
  });
  return handler.fetch(request, { parsedBody: body });
};

// One merged MCP endpoint over two callbacks, for both protocol eras: stateless, POST only, no auth.
export const createGatewayHandler =
  (options: GatewayHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    const answer = await serve(options, request);
    for (const [key, value] of Object.entries(CORS_HEADERS)) answer.headers.set(key, value);
    return answer;
  };
