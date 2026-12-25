// The bounds of the merged MCP endpoint.
export const GATEWAY_LIMITS = {
  // A longer tool name is refused by common MCP clients.
  nameChars: 64,
  listMs: 30_000,
  // From the end of a failed read of a list: each list would wait listMs for a silent source.
  listRetryMs: 5_000,
  callMs: 120_000,
  // Of the read of the instructions of one source.
  instructionsMs: 3_000,
  // Of the joined instructions of all sources.
  instructionsChars: 8_000,
  viewMs: 3_000,
  viewKeepMs: 30_000,
  viewRetryMs: 5_000,
  viewSources: 64,
  // Of one source.
  viewHiddenTools: 512,
  answerBytes: 4 * 1024 * 1024,
  // Of all entries of one cache, as JSON; in memory an entry takes a few times more.
  keptBytes: 32 * 1024 * 1024,
} as const;
