import { type Express } from 'express';
import { MCP_PATH, mountMcp, type McpAppOptions } from './mcp-app.js';
import { type ToolEntry } from './tools.js';

// A shared cache must never hold what only one caller may see.
const checkCache = ({ connectorInfo, listing }: McpAppOptions, connectors: ToolEntry[]) => {
  const { list, result } = connectorInfo?.cache ?? {};
  const closed = connectors.find((entry) => entry.spec.scope !== 'public');
  if (list?.cacheScope === 'public' && listing === 'token')
    throw new Error('connectorInfo: a public list cache needs mcp.listing open');
  if (result?.cacheScope === 'public' && closed)
    throw new Error(`connectorInfo: a public result cache, but tool ${closed.name} needs a caller`);
};

// The connector profile beside the mcp tools: /mcp{rest} becomes /connector{rest}, tools by their own name.
export const mountWithConnector = (
  app: Express,
  options: McpAppOptions,
  connectors: ToolEntry[]
) => {
  const { connectorInfo, ...own } = options;
  mountMcp(app, own);
  if (connectors.length === 0) return;
  checkCache(options, connectors);
  const paths = (options.paths ?? [MCP_PATH]).map((path) => path.replace(/^\/mcp/, '/connector'));
  const instructions = connectorInfo?.instructions;
  mountMcp(app, { ...options, tools: connectors, paths, bare: true, instructions });
};
