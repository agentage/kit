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
  CREATE_VTABLE: 29,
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

// Reads only (no pragma, temp object); a data write passes so the read-only file refuses it on every Node.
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

// Tables that expose pages of the file itself.
const PAGE_TABLES: ReadonlySet<string> = new Set(['dbstat', 'sqlite_dbpage']);

// fts5 reads it on each call; only the read form, never a set one.
const isDataVersionRead = (action: number, arg1: string | null, arg2: string | null) =>
  action === ACTION.PRAGMA && arg1?.toLowerCase() === 'data_version' && arg2 === null;

// VACUUM INTO asks as ATTACH, so one rule keeps every handle on its own file.
export const authorize = (
  mode: DatabaseMode,
  action: number,
  arg1: string | null,
  arg2: string | null
): number => {
  if (action === ACTION.ATTACH || action === ACTION.DETACH) return SQLITE_DENY;
  if (action === ACTION.FUNCTION && (arg2 ?? arg1) === 'load_extension') return SQLITE_DENY;
  if (action === ACTION.READ && PAGE_TABLES.has((arg1 ?? '').toLowerCase())) return SQLITE_DENY;
  if (isDataVersionRead(action, arg1, arg2)) return SQLITE_OK;
  if (mode === 'write' && !WRITE_ALLOWED.has(action)) return SQLITE_DENY;
  if (mode === 'read' && !READ_ALLOWED.has(action)) return SQLITE_DENY;
  return SQLITE_OK;
};

const MIGRATION_PRAGMAS: ReadonlySet<string> = new Set([
  'foreign_keys',
  'defer_foreign_keys',
  'foreign_key_list',
  'foreign_key_check',
  'table_info',
  'table_xinfo',
  'index_list',
  'index_info',
  'index_xinfo',
]);
// The only virtual table modules a migration may create; dbstat and the rest are refused.
export const MIGRATION_MODULES: ReadonlySet<string> = new Set([
  'fts3',
  'fts4',
  'fts5',
  'fts5vocab',
  'rtree',
]);
const REFUSED_FUNCTIONS: ReadonlySet<string> = new Set(['load_extension', 'fts3_tokenizer']);

// A migration changes the schema, but never leaves its file, its transaction or its limits.
export const authorizeMigration = (
  action: number,
  arg1: string | null,
  arg2: string | null
): number => {
  if (action === ACTION.ATTACH || action === ACTION.DETACH) return SQLITE_DENY;
  if (action === ACTION.TRANSACTION) return SQLITE_DENY;
  if (action === ACTION.READ && PAGE_TABLES.has((arg1 ?? '').toLowerCase())) return SQLITE_DENY;
  if (action === ACTION.CREATE_VTABLE && !MIGRATION_MODULES.has((arg2 ?? '').toLowerCase()))
    return SQLITE_DENY;
  if (action === ACTION.PRAGMA && arg1?.toLowerCase() === 'page_size' && arg2 === null)
    return SQLITE_OK;
  if (action === ACTION.FUNCTION && REFUSED_FUNCTIONS.has((arg2 ?? arg1 ?? '').toLowerCase()))
    return SQLITE_DENY;
  if (action === ACTION.PRAGMA && !MIGRATION_PRAGMAS.has((arg1 ?? '').toLowerCase()))
    return SQLITE_DENY;
  return SQLITE_OK;
};
