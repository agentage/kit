import { SharedError } from '../shared/shared-error.js';
import { type Database } from '../shared/shared.types.js';
import { sqlError } from '../shared/sql-error.js';
import { type DbOutcome, type DbRequest, MAX_BATCH_STEPS } from './broker-protocol.js';

// One call's bounds: its size, its params, and the calls open at once for one child.
export const REQUEST_CAPS = {
  maxBytes: 8 * 1024 * 1024,
  maxParams: 999,
  maxInFlight: 32,
  maxSteps: MAX_BATCH_STEPS,
};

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

// Row by row: a reply over the caps stops before its rows fill the memory of the process.
export const cappedRows = (rows: Iterable<unknown>, caps = REPLY_CAPS): unknown[] => {
  const kept: unknown[] = [];
  let bytes = 0;
  for (const row of rows) {
    bytes += sizeOf(row);
    if (kept.push(row) > caps.maxRows) throw tooLarge(`more than ${caps.maxRows} rows`);
    if (bytes > caps.maxBytes) throw tooLarge(`more than ${caps.maxBytes} bytes`);
  }
  return kept;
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

const SQLITE_NOMEM = 7;

// A call past the memory limit of its process (SQLite's NOMEM, or a reply that cannot be copied).
export const NO_MEMORY: DbOutcome = {
  ok: false,
  code: 'TOO_LARGE',
  message: 'the call needs more memory than its database process may use',
};

// SQLite's own errors take the code the cli handle gives them; NOMEM is the call's size.
export const dbError = (err: unknown): SharedError =>
  (err as { errcode?: unknown } | null)?.errcode === SQLITE_NOMEM
    ? new SharedError('TOO_LARGE', NO_MEMORY.message)
    : sqlError(err);

// A kit refusal keeps its code.
export const outcomeOf = (err: unknown): DbOutcome => {
  const { code, message } = dbError(err);
  return { ok: false, code, message };
};

export const settled = async (fn: () => Promise<unknown>): Promise<DbOutcome> => {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    return outcomeOf(err);
  }
};
