import { type DatabaseMode } from '../shared/shared.types.js';

// SQLite's stable authorizer codes; node:sqlite names only some of them, and Node 22 none.
export const SQLITE_OK = 0;
export const SQLITE_DENY = 1;

export const ACTION = {
  DELETE: 9,
  INSERT: 18,
  PRAGMA: 19,
  READ: 20,
  SELECT: 21,
  TRANSACTION: 22,
  UPDATE: 23,
  ATTACH: 24,
  DETACH: 25,
  FUNCTION: 31,
  SAVEPOINT: 32,
  RECURSIVE: 33,
} as const;

// Data changes only: no schema, no pragma, no temp table or trigger.
const WRITE_ALLOWED: ReadonlySet<number> = new Set([
  ACTION.DELETE,
  ACTION.INSERT,
  ACTION.READ,
  ACTION.SELECT,
  ACTION.TRANSACTION,
  ACTION.UPDATE,
  ACTION.FUNCTION,
  ACTION.SAVEPOINT,
  ACTION.RECURSIVE,
]);

// Reads only: no pragma (writable_schema), no temp table, view or trigger; BEGIN for batch.
// A data write passes so the read-only file refuses it with SQLITE_READONLY on every Node.
const READ_ALLOWED: ReadonlySet<number> = new Set([
  ACTION.DELETE,
  ACTION.INSERT,
  ACTION.UPDATE,
  ACTION.READ,
  ACTION.SELECT,
  ACTION.TRANSACTION,
  ACTION.FUNCTION,
  ACTION.RECURSIVE,
]);

// VACUUM INTO asks as ATTACH, so one rule keeps every handle on its own file.
export const authorize = (
  mode: DatabaseMode,
  action: number,
  arg1: string | null,
  arg2: string | null
): number => {
  if (action === ACTION.ATTACH || action === ACTION.DETACH) return SQLITE_DENY;
  if (action === ACTION.FUNCTION && (arg2 ?? arg1) === 'load_extension') return SQLITE_DENY;
  if (mode === 'write' && !WRITE_ALLOWED.has(action)) return SQLITE_DENY;
  if (mode === 'read' && !READ_ALLOWED.has(action)) return SQLITE_DENY;
  return SQLITE_OK;
};
