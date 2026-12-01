import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { sqlFiles } from '../store/migrations.js';

export interface Migration {
  name: string;
  sql: string;
}

// migrations/sqlite/<name>/NNN-name.sql in the owner's package, in filename order.
export const sqliteMigrations = async (ownerDir: string, name: string): Promise<Migration[]> => {
  const dir = join(ownerDir, 'migrations', 'sqlite', name);
  const names = await sqlFiles(dir);
  return Promise.all(
    names.map(async (file) => ({ name: file, sql: await readFile(join(dir, file), 'utf8') }))
  );
};

export const userVersion = (db: DatabaseSync): number =>
  Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);

// Another process may hold the write lock while it switches a fresh file: retry, then fail.
export const withBusyRetry = async <T>(fn: () => T, tries = 20): Promise<T> => {
  for (let at = 1; ; at++) {
    try {
      return fn();
    } catch (err) {
      const busy = /database is locked|SQLITE_BUSY/i.test((err as Error).message);
      if (!busy || at >= tries) throw err;
      await sleep(50 * at);
    }
  }
};

const applyOne = (db: DatabaseSync, at: number, migration: Migration): void => {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Re-read under the write lock: a second process may have applied it meanwhile.
    if (userVersion(db) === at) {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${at + 1}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw new Error(`sqlite migration ${migration.name}: ${(err as Error).message}`, {
      cause: err,
    });
  }
};

// user_version counts the applied files; each file runs in its own write transaction.
export const migrateSqlite = async (db: DatabaseSync, migrations: Migration[]): Promise<number> => {
  for (const [at, migration] of migrations.entries()) {
    if (userVersion(db) > at) continue;
    await withBusyRetry(() => applyOne(db, at, migration));
  }
  return userVersion(db);
};
