const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const SIGNALS = ['pg_terminate_backend(integer, bigint)', 'pg_cancel_backend(integer)'];
// Write WAL (read calls too) or a large object (disk with no table) with no grant; a test lists pg_proc for the rest.
export const WRITERS = [
  'pg_logical_emit_message(boolean, text, text, boolean)',
  'pg_logical_emit_message(boolean, text, bytea, boolean)',
  'lo_create(oid)',
  'lo_creat(integer)',
  'lo_from_bytea(oid, bytea)',
  'lo_put(oid, bigint, bytea)',
  'lowrite(integer, bytea)',
  'lo_truncate(integer, integer)',
  'lo_truncate64(integer, bigint)',
];

// Run by the superuser in each extension database (pg_language and pg_proc are per database).
export const lockdownSql = (owner: string, guard: string): string[] => [
  // No DO for the app login: a gate miss cannot run code that raises what it read.
  'REVOKE USAGE ON LANGUAGE plpgsql FROM PUBLIC',
  `GRANT USAGE ON LANGUAGE plpgsql TO ${ident(owner)}`,
  // A role may signal its own backends: without this a call ends calls of other users.
  `REVOKE EXECUTE ON FUNCTION ${SIGNALS.join(', ')} FROM PUBLIC`,
  `GRANT EXECUTE ON FUNCTION ${SIGNALS.join(', ')} TO ${ident(guard)}`,
  `REVOKE EXECUTE ON FUNCTION ${WRITERS.join(', ')} FROM PUBLIC`,
];
