// The bounds of the merged MCP endpoint.
export const GATEWAY_LIMITS = {
  // A longer tool name is refused by common MCP clients.
  nameChars: 64,
  listMs: 30_000,
  callMs: 120_000,
  viewMs: 3_000,
  viewKeepMs: 30_000,
  viewRetryMs: 5_000,
  viewSources: 64,
  // Of one source.
  viewHiddenTools: 512,
  bodyBytes: 1024 * 1024,
  answerBytes: 4 * 1024 * 1024,
} as const;
