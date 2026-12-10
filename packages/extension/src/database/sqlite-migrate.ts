import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { sqlFiles } from '../store/migrations.js';
import { SharedError } from '../shared/shared-error.js';
import { authorizeMigration } from './authorizer.js';

export interface Migration {
  name: string;
  sql: string;
}

// The most one migration file may hold; the data service refuses a larger one when it stores it.
export const MIGRATION_MAX_BYTES = 1024 * 1024;

// O_NOFOLLOW refuses a symlink; O_NONBLOCK keeps a FIFO from hanging the open; fstat then keeps only a plain, small file.
const readPlain = async (path: string): Promise<string> => {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(path, flags);
  try {
    const { size, mode } = await handle.stat();
    if ((mode & constants.S_IFMT) !== constants.S_IFREG || size > MIGRATION_MAX_BYTES)
      throw new SharedError(
        'UNAVAILABLE',
        `${path}: not a regular file of at most ${MIGRATION_MAX_BYTES} bytes`
      );
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
};

// The NNN-name.sql files of one folder, in filename order.
export const migrationsIn = async (dir: string): Promise<Migration[]> => {
  const names = await sqlFiles(dir);
  return Promise.all(
    names.map(async (file) => ({ name: file, sql: await readPlain(join(dir, file)) }))
  );
};

// migrations/sqlite/<name>/ in the owner's package.
export const sqliteMigrations = (ownerDir: string, name: string): Promise<Migration[]> =>
  migrationsIn(join(ownerDir, 'migrations', 'sqlite', name));

// migrations/postgres/<name>/ in the owner's package: the files of a local postgres database.
export const postgresMigrations = (ownerDir: string, name: string): Promise<Migration[]> =>
  migrationsIn(join(ownerDir, 'migrations', 'postgres', name));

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

// The authorizer is set only around the file's own SQL: the ledger pragma below is the kit's.
const execGuarded = (db: DatabaseSync, sql: string): void => {
  const guard = db as Partial<DatabaseSync>;
  guard.setAuthorizer?.(authorizeMigration);
  try {
    db.exec(sql);
  } finally {
    guard.setAuthorizer?.(null);
  }
};

const applyOne = (db: DatabaseSync, at: number, migration: Migration): void => {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Re-read under the write lock: a second process may have applied it meanwhile.
    if (userVersion(db) === at) {
      execGuarded(db, migration.sql);
      db.exec(`PRAGMA user_version = ${at + 1}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    const { errcode } = err as { errcode?: number };
    const message = `sqlite migration ${migration.name}: ${(err as Error).message}`;
    // The wire code (QUOTA, NOT_ALLOWED) comes from SQLite's own code, so it is kept.
    throw Object.assign(new Error(message, { cause: err }), { errcode });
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
