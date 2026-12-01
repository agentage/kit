import {
  type Database,
  type DbOutcome,
  type DbRequest,
  SharedError,
} from '@agentage/extension/internal';

export interface ReplyCaps {
  maxRows: number;
  maxBytes: number;
}

// One reply crosses two message hops (worker, then IPC): a bound keeps the daemon's memory flat.
export const REPLY_CAPS: ReplyCaps = { maxRows: 10_000, maxBytes: 16 * 1024 * 1024 };

export type DbCall = Pick<DbRequest, 'op' | 'sql' | 'params' | 'steps'>;

// A rough size: text and blob bytes, 8 per number; enough to refuse a reply that is too big.
export const sizeOf = (value: unknown): number => {
  if (typeof value === 'string') return Buffer.byteLength(value);
  if (value instanceof Uint8Array) return value.byteLength;
  if (value === null || typeof value !== 'object') return 8;
  return Object.entries(value).reduce((sum, [key, v]) => sum + key.length + sizeOf(v), 0);
};

const tooLarge = (why: string) =>
  new SharedError('TOO_LARGE', `the reply is too large (${why}): ask for fewer rows`);

const capped = <T>(value: T, caps: ReplyCaps): T => {
  if (Array.isArray(value) && value.length > caps.maxRows)
    throw tooLarge(`more than ${caps.maxRows} rows`);
  if (sizeOf(value) > caps.maxBytes) throw tooLarge(`more than ${caps.maxBytes} bytes`);
  return value;
};

const sqlOf = (call: DbCall): string => {
  if (call.sql === undefined) throw new SharedError('BAD_SQL', `${call.op} needs sql`);
  return call.sql;
};

// The four calls of ctx.db() on the daemon's handle.
export const runCall = async (db: Database, call: DbCall, caps = REPLY_CAPS): Promise<unknown> => {
  if (call.op === 'batch') return void (await db.batch(call.steps ?? []));
  if (call.op === 'run') return db.run(sqlOf(call), call.params);
  if (call.op === 'get') return capped(await db.get(sqlOf(call), call.params), caps);
  return capped(await db.all(sqlOf(call), call.params), caps);
};

// SQLite's own words (not authorized, no such table) are BAD_SQL; a kit refusal keeps its code.
export const outcomeOf = (err: unknown): DbOutcome =>
  err instanceof SharedError
    ? { ok: false, code: err.code, message: err.message }
    : { ok: false, code: 'BAD_SQL', message: (err as Error).message };

export const settled = async (fn: () => Promise<unknown>): Promise<DbOutcome> => {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    return outcomeOf(err);
  }
};
