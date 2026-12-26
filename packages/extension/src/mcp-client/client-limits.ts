// The bounds of one request to the MCP endpoint of a part.
export const PART_CLIENT_LIMITS = {
  listMs: 30_000,
  callMs: 120_000,
  // Of the read of the instructions of one source.
  instructionsMs: 3_000,
  answerBytes: 4 * 1024 * 1024,
} as const;
