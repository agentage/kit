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
  method?: unknown;
  params?: { name?: unknown; clientInfo?: { name?: unknown } };
}

// One message, or each one of a 2025 batch.
export const messagesOf = (body: unknown) => [body].flat() as (Message | null)[];

export const PARSE_ERROR = refusal(-32700, 'Parse error');
export const METHOD_NOT_ALLOWED = refusal(-32000, 'Method not allowed.');
export const TOO_MANY_CALLS = refusal(-32600, 'Too many tools/call messages in one batch');
export const BODY_TOO_LARGE = refusal(-32000, 'Request body too large');
