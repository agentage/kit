import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type * as NodeSqlite from 'node:sqlite';
import type { DatabaseSync } from 'node:sqlite';
import { SharedError } from '../shared/shared-error.js';
import { type DatabaseMode } from '../shared/shared.types.js';
import { authorize } from './authorizer.js';
import { databaseFile, moveLegacyDatabase, type DatabasePlace } from './database-path.js';
import { databaseOf, type DatabaseHandle } from './sqlite-database.js';
import {
  migrateSqlite,
  sqliteMigrations,
  userVersion,
  withBusyRetry,
  type Migration,
} from './sqlite-migrate.js';

export { databaseFile };

export interface OpenDatabaseInput extends DatabasePlace {
  // The owner's package folder: its migrations/sqlite/<name>/ run on an own open.
  ownerDir: string;
  mode: DatabaseMode;
  busyMs?: number;
  // A host that builds and checks its own path (the data service) names the file.
  file?: string;
}

export const BUSY_MS = 5_000;

type Sqlite = typeof NodeSqlite;

// Dynamic: a sealed child runs with --no-experimental-sqlite, and this module must still load there.
const loadSqlite = async (): Promise<Sqlite> => {
  try {
    return await import('node:sqlite');
  } catch {
    throw new SharedError('UNAVAILABLE', 'node:sqlite is not available in this process');
  }
};

const authorizerIn = (sqlite: Sqlite): boolean =>
  typeof (sqlite.DatabaseSync.prototype as Partial<DatabaseSync>).setAuthorizer === 'function';

// Whether this process can open a write handle (and refuse ATTACH): Node 24.10 or later.
export const hasAuthorizer = async (): Promise<boolean> =>
  loadSqlite().then(authorizerIn, () => false);

// Pragmas first: the authorizer of a write handle refuses every pragma.
const guarded = (db: DatabaseSync, mode: DatabaseMode, busyMs: number): DatabaseSync => {
  db.exec(`PRAGMA busy_timeout = ${busyMs}`);
  (db as Partial<DatabaseSync>).enableDefensive?.(true);
  (db as Partial<DatabaseSync>).setAuthorizer?.((action, a1, a2) =>
    authorize(mode, action, a1, a2)
  );
  return db;
};

const openOwn = async (sqlite: Sqlite, file: string, busyMs: number, migrations: Migration[]) => {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = ${busyMs}`);
    await withBusyRetry(() => db.exec('PRAGMA journal_mode = WAL'));
    await migrateSqlite(db, migrations);
    return guarded(db, 'own', busyMs);
  } catch (err) {
    db.close();
    throw err;
  }
};

// A consumer never migrates: a missing or older file gets the owner's migrations first.
const ensureMigrated = async (
  sqlite: Sqlite,
  file: string,
  busyMs: number,
  migrations: Migration[]
) => {
  if (existsSync(file)) {
    const probe = new sqlite.DatabaseSync(file, { readOnly: true });
    probe.exec(`PRAGMA busy_timeout = ${busyMs}`);
    const behind = userVersion(probe) < migrations.length;
    probe.close();
    if (!behind) return;
  }
  (await openOwn(sqlite, file, busyMs, migrations)).close();
};

// The file of one named database: own migrates; read is read-only; write changes data, never schema.
export const openDatabase = async (input: OpenDatabaseInput): Promise<DatabaseHandle> => {
  const { mode, busyMs = BUSY_MS } = input;
  const file = input.file ?? databaseFile(input);
  if (!input.file) await moveLegacyDatabase(input);
  const sqlite = await loadSqlite();
  if (mode === 'write' && !authorizerIn(sqlite))
    throw new SharedError(
      'NO_AUTHORIZER',
      `database ${input.ownerId}.${input.name}: write needs Node 24.10 or later`
    );
  const migrations = await sqliteMigrations(input.ownerDir, input.name);
  if (mode === 'own') return databaseOf(await openOwn(sqlite, file, busyMs, migrations), mode);
  await ensureMigrated(sqlite, file, busyMs, migrations);
  const db = new sqlite.DatabaseSync(file, { readOnly: mode === 'read' });
  return databaseOf(guarded(db, mode, busyMs), mode);
};
