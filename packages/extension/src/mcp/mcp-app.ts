import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import cors from 'cors';
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';
import { requestScope } from '../agcid/current.js';
import { setCaller, strongest, type Access, type Caller } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { declaredType, printable } from '../log/who.js';
import { BODY_LIMIT, createPartApp, resourceDocAt, type PartAppBase } from '../server/app.js';
import { type ConnectorInfo } from './connector-info.js';
import {
  batchRefusal,
  BODY_TOO_LARGE,
  isOpening,
  MCP_CORS,
  messagesOf,
  METHOD_NOT_ALLOWED,
  PARSE_ERROR,
  parsed,
  refusalFields,
  refusedRequest,
} from './mcp-http.js';
import { authInfoOf, serverFactory } from './server.js';
import { nameOf, type Instructions, type ToolEntry } from './tools.js';

export interface McpAppOptions extends PartAppBase {
  tools: ToolEntry[];
  listing: 'open' | 'token';
  instructions?: Instructions;
  // The connector profile: tools listed by their own name.
  bare?: boolean;
  // Only on the connector profile: its name, title, site and cache hints.
  connectorInfo?: ConnectorInfo | undefined;
  // Where the endpoint is: /mcp in a part image, /mcp/{id} in a host process.
  paths?: string[];
}

export const MCP_PATH = '/mcp';

// The endpoint of an extension on a host that runs many: the daemon routes it to its child.
export const mcpPathOf = (id: string): string => `${MCP_PATH}/${id}`;

const isListing = (body: unknown): boolean =>
  messagesOf(body).some((message) => message?.method === 'tools/list');

// The tool of each tools/call; undefined for a name no tool has.
const calledTools = (options: McpAppOptions, body: unknown): (ToolEntry | undefined)[] =>
  messagesOf(body)
    .filter((message) => message?.method === 'tools/call')
    .map((message) => {
      const id = options.pkg.agentage.id;
      return options.tools.find((t) => nameOf(id, t.name, options.bare) === message?.params?.name);
    });

// Each tools/call needs its tool's declared scope (read when it declares none).
const callAccess = (options: McpAppOptions, body: unknown): Access[] =>
  calledTools(options, body).map((entry) => entry?.spec.scope ?? 'read');

// Plain admin may pass only when all that needs a token is calls of admin tools, none admin: own.
const isWideCall = (options: McpAppOptions, body: unknown, needed: Access[]): boolean => {
  const called = calledTools(options, body);
  const wide = called.every((t) => t?.spec.scope === 'admin' && t.spec.admin !== 'own');
  return wide && called.length > 0 && called.length === needed.length;
};

// Instructions made per caller: the opening message reads a bearer when one is sent.
const openingAccess = (options: McpAppOptions, body: unknown): Access[] =>
  typeof options.instructions === 'function' && isOpening(body) ? ['optional'] : [];

// An open list needs no token: a good one only cuts the list, a bad one counts as none.
const listCaller = async (options: McpAppOptions, req: Request, at: string) => {
  const authorization = req.get('authorization');
  if (!options.tokenCheck || !authorization) return null;
  return options.tokenCheck(authorization, 'read', at).catch(() => null);
};

// Tokens off: calls stay anonymous and a closed listing refuses every tools/list (nothing can verify).
const guard = async (options: McpAppOptions, req: Request, body: unknown, at: string) => {
  const listing = options.listing === 'token' && isListing(body) ? (['read'] as Access[]) : [];
  const needed = [...listing, ...callAccess(options, body), ...openingAccess(options, body)];
  if (!options.tokenCheck) {
    if (listing.length > 0) throw fail('UNAUTHORIZED', 'tools/list needs a token');
    return null;
  }
  if (needed.length === 0 && !isListing(body)) return null;
  const caller: Caller | null =
    needed.length === 0
      ? await listCaller(options, req, at)
      : await options.tokenCheck(
          req.get('authorization'),
          strongest(needed),
          at,
          isWideCall(options, body, needed)
        );
  setCaller(req, caller);
  return caller;
};

// A tools/call leaves its mcp row and no http row (Q1); initialize names the client (Q14).
const markRow = (options: McpAppOptions, req: Request, res: Response, body: unknown): void => {
  const messages = messagesOf(body);
  const scope = requestScope.getStore();
  // An unknown tool never reaches a handler, so it keeps its http row.
  if (calledTools(options, body).some((tool) => tool)) {
    res.locals['toolCall'] = true;
    if (scope) scope.user_type = declaredType((name) => req.get(name)) ?? 'agent';
  }
  const name = messages.find((m) => m?.method === 'initialize')?.params?.clientInfo?.name;
  if (typeof name === 'string') res.locals['clientInfo'] = printable(name).slice(0, 64);
};

const webRequest = (req: Request, body: Buffer): globalThis.Request => {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value);
  }
  return new globalThis.Request(`http://${req.get('host') ?? 'mcp'}${MCP_PATH}`, {
    method: 'POST',
    headers,
    body,
  });
};

export const sendWebAnswer = async (
  response: globalThis.Response,
  res: Response,
  noStore: boolean
) => {
  res.status(response.status);
  response.headers.forEach(
    (value, key) => void (key !== 'set-cookie' && res.setHeader(key, value))
  );
  // After the SDK headers: its SSE answer sets no-cache, which a token-checked answer overrides.
  if (noStore) res.setHeader('Cache-Control', 'no-store');
  if (!response.body) return void res.end();
  await pipeline(Readable.fromWeb(response.body as never), res);
};

const handle =
  (handler: McpHttpHandler, options: McpAppOptions, at: string) =>
  async (req: Request, res: Response): Promise<void> => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const message = parsed(body.toString('utf8'));
    // The SDK reads a body again when given none (a BOM, say): it must only run what guard read.
    if (message === undefined) return void res.status(400).json(PARSE_ERROR);
    const refused = batchRefusal(message);
    if (refused) return void res.status(400).json(refused);
    const caller = await guard(options, req, message, at);
    markRow(options, req, res, message);
    const authInfo = authInfoOf(caller, isOpening(message), req.get('authorization'));
    const fields = () => refusalFields(message, (name) => req.get(name));
    const answer = await refusedRequest.run(fields, () =>
      handler.fetch(webRequest(req, body), { parsedBody: message, authInfo })
    );
    await sendWebAnswer(answer, res, caller !== null);
  };

// The exact bytes. A body over the limit gets a JSON-RPC error, as every refusal of this endpoint.
const readRaw = (): RequestHandler => {
  const raw = express.raw({ type: () => true, limit: BODY_LIMIT });
  return (req, res, next) =>
    raw(req, res, (err?: unknown) => {
      if ((err as { type?: unknown } | undefined)?.type !== 'entity.too.large') return next(err);
      res.status(413).json(BODY_TOO_LARGE);
    });
};

const methodNotAllowed = (_req: Request, res: Response): void => {
  res.setHeader('Allow', 'POST');
  res.status(405).json(METHOD_NOT_ALLOWED);
};

// Stateless Streamable HTTP on SDK v2: POST only, GET and DELETE (sessions) answer 405.
export const mountMcp = (app: Express, options: McpAppOptions): void => {
  const { pkg, bare, resource, connectorInfo: info } = options;
  const identity = { id: pkg.agentage.id, version: pkg.version, bare, info };
  const factory = serverFactory(identity, options.tools, options.log, options.instructions);
  const handler = createMcpHandler(factory, {
    legacy: 'stateless',
    onerror: (err) =>
      options.log.warn('mcp request refused', {
        ...refusedRequest.getStore()?.(),
        reason: err.message,
      }),
  });
  const raw = readRaw();
  for (const path of options.paths ?? [MCP_PATH]) {
    app.use(path, cors(MCP_CORS));
    app.post(path, raw, handle(handler, options, path));
    app.all(path, methodNotAllowed);
    if (resource) resourceDocAt(app, path, resource);
  }
};

export const createMcpApp = (options: McpAppOptions): Express =>
  createPartApp({ ...options, part: 'mcp', mount: (app) => mountMcp(app, options) });
