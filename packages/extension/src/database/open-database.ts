import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseNameSchema, ExtensionIdSchema } from '../manifest/primitives.schema.js';
import type * as NodeSqlite from 'node:sqlite';
import type { DatabaseSync } from 'node:sqlite';
import { SharedError } from '../shared/shared-error.js';
import { type DatabaseMode } from '../shared/shared.types.js';
import { authorize } from './authorizer.js';
import { databaseOf, type DatabaseHandle } from './sqlite-database.js';
import {
  migrateSqlite,
  sqliteMigrations,
  userVersion,
  withBusyRetry,
  type Migration,
} from './sqlite-migrate.js';

export interface OpenDatabaseInput {
  // The machine's data folder: the file is <dataDir>/<ownerId>/sqlite/<name>.db.
  dataDir: string;
  ownerId: string;
  // The owner's package folder: its migrations/sqlite/<name>/ run on an own open.
  ownerDir: string;
  name: string;
  mode: DatabaseMode;
  busyMs?: number;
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

const badName = (why: string) => new SharedError('BAD_NAME', why);

// The ids are checked and the path must stay in <dataDir>/<ownerId>/sqlite/.
export const databaseFile = (
  i: Pick<OpenDatabaseInput, 'dataDir' | 'ownerId' | 'name'>
): string => {
  if (!ExtensionIdSchema.safeParse(i.ownerId).success)
    throw badName(`database owner ${JSON.stringify(i.ownerId)} is not an extension id`);
  if (!DatabaseNameSchema.safeParse(i.name).success)
    throw badName(`database name ${JSON.stringify(i.name)} is not [a-z][a-z0-9-]*`);
  const dir = resolve(i.dataDir, i.ownerId, 'sqlite');
  const file = resolve(dir, `${i.name}.db`);
  if (dirname(file) !== dir) throw badName(`database ${i.name} leaves ${dir}`);
  return file;
};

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
  const file = databaseFile(input);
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
