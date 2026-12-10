import { createHash } from 'node:crypto';
import { fail } from '../envelope/envelope.js';

export type MigrationFile = { name: string; sql: string };

// One file is one DO statement: a COMMIT, a ROLLBACK, a SAVEPOINT or a COPY of the file is refused there,
// so the file cannot leave the transaction of its migration.
export const MIGRATION_SETTING = 'agentage.migration';
export const migrationRunSql = `do $m$ begin execute pg_catalog.current_setting('${MIGRATION_SETTING}'); end $m$`;

// The ledger of one database: agentage.migrations (name, sha256).
export const ledgerSql = 'insert into agentage.migrations (name, sha256) values ($1, $2)';

export const shaOf = (sql: string): string =>
  createHash('sha256').update(sql, 'utf8').digest('hex');

// An applied file keeps its hash; a new file sorts after every applied one.
export const pendingOf = (files: MigrationFile[], done: Map<string, string>): MigrationFile[] => {
  const last = [...done.keys()].sort().at(-1) ?? '';
  const pending = [...files].sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { name, sql } of pending) {
    const held = done.get(name);
    if (held !== undefined && held !== shaOf(sql))
      throw fail('CONFLICT', `migration ${name} changed after it was applied`);
    if (held === undefined && name < last)
      throw fail('CONFLICT', `migration ${name} sorts before the applied ${last}`);
  }
  return pending.filter((f) => !done.has(f.name));
};
