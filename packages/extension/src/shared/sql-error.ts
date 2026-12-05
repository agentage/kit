import { SharedError, type SharedErrorCode } from './shared-error.js';

// SQLite primary result codes: the low byte of errcode.
const BY_PRIMARY: Readonly<Record<number, SharedErrorCode>> = {
  5: 'BUSY',
  6: 'BUSY',
  8: 'READ_ONLY',
  13: 'QUOTA',
  18: 'TOO_LARGE',
  23: 'NOT_ALLOWED',
};

const codeOf = (err: unknown): SharedErrorCode => {
  const { errcode, message } = (err ?? {}) as { errcode?: unknown; message?: unknown };
  const named = typeof errcode === 'number' ? BY_PRIMARY[errcode & 0xff] : undefined;
  if (named) return named;
  // A refused function comes as a general error (errcode 1) with SQLite's "not authorized" words.
  return typeof message === 'string' && /not authorized/i.test(message) ? 'NOT_ALLOWED' : 'BAD_SQL';
};

// The one mapping of SQLite's own errors, for the cli handle and the daemon; the message is SQLite's, no params.
export const sqlError = (err: unknown): SharedError =>
  err instanceof SharedError
    ? err
    : new SharedError(codeOf(err), err instanceof Error ? err.message : String(err));
