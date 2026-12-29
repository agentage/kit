import { AsyncLocalStorage } from 'node:async_hooks';
import { printable } from '../log/who.js';
import { PUBLIC_CORS } from '../server/app.js';

const MCP_HEADERS = ['Mcp-Protocol-Version', 'Mcp-Method', 'Mcp-Name', 'Accept'];
export const MCP_CORS = {
  ...PUBLIC_CORS,
  allowedHeaders: [...(PUBLIC_CORS.allowedHeaders as string[]), ...MCP_HEADERS],
};

const refusal = (code: number, message: string) => ({
  jsonrpc: '2.0',
  error: { code, message },
  id: null,
});

// undefined: no JSON.
export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

interface Message {
  id?: unknown;
  method?: unknown;
  params?: {
    name?: unknown;
    clientInfo?: { name?: unknown };
    protocolVersion?: unknown;
    _meta?: Record<string, unknown>;
  };
}

// One message, or each one of a 2025 batch.
export const messagesOf = (body: unknown) => [body].flat() as (Message | null)[];

// The calls of one 2025 batch run at the same time.
const BATCH_CALLS = 8;
export const callsIn = (body: unknown): number =>
  messagesOf(body).filter((message) => message?.method === 'tools/call').length;

export const hasList = (body: unknown): boolean =>
  messagesOf(body).some((message) => message?.method === 'tools/list');

const OPENING = new Set(['initialize', 'server/discover']);
export const isOpening = (body: unknown): boolean =>
  messagesOf(body).some((message) => OPENING.has(String(message?.method)));

type Header = (name: string) => string | null | undefined;

const shortOf = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' ? printable(value).slice(0, max) || undefined : undefined;

const methodOf = (body: unknown): string =>
  Array.isArray(body) ? 'batch' : (shortOf((body as Message | null)?.method, 64) ?? 'unparsed');

// A 2026 request names its version and client in _meta, not in an initialize body.
export const refusalFields = (body: unknown, header: Header) => {
  const messages = messagesOf(body);
  const init = messages.find((m) => m?.method === 'initialize')?.params;
  const meta = messages.find((m) => m?.params?._meta)?.params?._meta;
  const info = init?.clientInfo ?? meta?.['io.modelcontextprotocol/clientInfo'];
  const version = init?.protocolVersion ?? meta?.['io.modelcontextprotocol/protocolVersion'];
  const agent = header('user-agent')?.split(/[/ ]/)[0];
  return {
    method: methodOf(body),
    protocolHeader: shortOf(header('mcp-protocol-version'), 20),
    bodyVersion: shortOf(version, 20),
    hasSession: Boolean(header('mcp-session-id')),
    client: shortOf((info as { name?: unknown } | undefined)?.name, 40) ?? shortOf(agent, 40),
  };
};

// onerror of a shared SDK handler gets no request: the fields reach it here.
export const refusedRequest = new AsyncLocalStorage<() => ReturnType<typeof refusalFields>>();

export const PARSE_ERROR = refusal(-32700, 'Parse error');
export const METHOD_NOT_ALLOWED = refusal(-32000, 'Method not allowed.');
const TOO_MANY_CALLS = refusal(-32600, 'Too many tools/call messages in one batch');
const REPEATED_ID = refusal(-32600, 'Two requests in one batch have the same id');
export const BODY_TOO_LARGE = refusal(-32000, 'Request body too large');

// Two requests with one id: both would run, and the client would get one answer.
const repeatsId = (body: unknown): boolean => {
  const requests = messagesOf(body).filter((m) => m?.method !== undefined && m.id !== undefined);
  return new Set(requests.map((m) => m?.id)).size < requests.length;
};

// The 400 of a batch that must not run; undefined: it may.
export const batchRefusal = (body: unknown) => {
  if (callsIn(body) > BATCH_CALLS) return TOO_MANY_CALLS;
  return repeatsId(body) ? REPEATED_ID : undefined;
};
