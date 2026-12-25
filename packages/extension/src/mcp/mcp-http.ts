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

export const PARSE_ERROR = refusal(-32700, 'Parse error');
export const METHOD_NOT_ALLOWED = refusal(-32000, 'Method not allowed.');
export const TOO_MANY_CALLS = refusal(-32600, 'Too many tools/call messages in one batch');
export const BODY_TOO_LARGE = refusal(-32000, 'Request body too large');
