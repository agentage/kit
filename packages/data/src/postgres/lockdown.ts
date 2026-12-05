const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const SIGNALS = 'pg_terminate_backend(integer, bigint), pg_cancel_backend(integer)';

// Run by the superuser in each extension database (pg_language and pg_proc are per database).
export const lockdownSql = (owner: string, guard: string): string[] => [
  // No DO for the app login: a gate miss cannot run code that raises what it read.
  'REVOKE USAGE ON LANGUAGE plpgsql FROM PUBLIC',
  `GRANT USAGE ON LANGUAGE plpgsql TO ${ident(owner)}`,
  // A role may signal its own backends: without this a call ends calls of other users.
  `REVOKE EXECUTE ON FUNCTION ${SIGNALS} FROM PUBLIC`,
  `GRANT EXECUTE ON FUNCTION ${SIGNALS} TO ${ident(guard)}`,
];
