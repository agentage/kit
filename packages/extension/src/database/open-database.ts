import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type * as NodeSqlite from 'node:sqlite';
import type { DatabaseSync } from 'node:sqlite';
import { SharedError } from '../shared/shared-error.js';
import { type DatabaseMode } from '../shared/shared.types.js';
import { authorize } from './authorizer.js';
import { databaseFile, moveLegacyDatabase, type DatabasePlace } from './database-path.js';
import { openGitDatabase } from './git-database.js';
import { openPgliteDatabase } from './pglite-database.js';
import { databaseOf, type DatabaseHandle } from './sqlite-database.js';
import {
  migrateSqlite,
  migrationsIn,
  sqliteMigrations,
  userVersion,
  withBusyRetry,
  type Migration,
} from './sqlite-migrate.js';

export { databaseFile };

export interface OpenDatabaseInput extends DatabasePlace {
  // The owner's package folder: its migrations/sqlite/<name>/ run on an open; none when left out.
  ownerDir?: string;
  mode: DatabaseMode;
  busyMs?: number;
  // A folder of NNN-name.sql files that the host stored itself (the data service); wins over ownerDir.
  migrationsDir?: string;
  // A host that builds and checks its own path (the data service) names the file.
  file?: string;
  // The file size limit of a writable handle, set as max_page_count; over it a write is QUOTA.
  maxBytes?: number;
  // SQLite limits of the handle; the daemon keeps LENGTH_LIMIT alone, the data service sets both.
  limits?: OpenLimits;
  // The local engine the owner declared: postgres runs on PGlite, git is a folder; left out, it is sqlite.
  type?: 'postgres' | 'git';
}

export interface OpenLimits {
  length: number;
  column?: number;
}

export const BUSY_MS = 5_000;

// The longest string or blob SQLite builds: a randomblob(4e8) is refused, not 400 MB of memory.
export const LENGTH_LIMIT = 16 * 1024 * 1024;
const DAEMON_LIMITS: OpenLimits = { length: LENGTH_LIMIT };
const limitsOf = (limits: OpenLimits = DAEMON_LIMITS) => ({ limits });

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

// Node 22 ignores the limits option: read each one back to know that it holds.
const limitsIn = (sqlite: Sqlite, limits: OpenLimits): boolean => {
  const db = new sqlite.DatabaseSync(':memory:', limitsOf(limits));
  const read = (db as Partial<DatabaseSync>).limits;
  const held = read?.length === limits.length && (limits.column ?? read?.column) === read?.column;
  db.close();
  return held;
};

// Whether this process holds the given limits (the data service needs them); LENGTH_LIMIT by default.
export const hasLengthLimit = async (limits: OpenLimits = DAEMON_LIMITS): Promise<boolean> =>
  loadSqlite().then(
    (sqlite) => limitsIn(sqlite, limits),
    () => false
  );

const pageCap = (db: DatabaseSync, maxBytes: number) => {
  const { page_size: size } = db.prepare('PRAGMA page_size').get() as { page_size: number };
  db.exec(`PRAGMA max_page_count = ${Math.max(1, Math.floor(maxBytes / size))}`);
};

type Guard = { mode: DatabaseMode; busyMs: number; maxBytes?: number; strict?: boolean };

// max_page_count does not bound a temp file: the service keeps temp tables, sorts and journals in memory (the kernel cap bounds it).
const memoryTemp = (db: DatabaseSync, strict: boolean | undefined) =>
  strict && db.exec('PRAGMA temp_store = MEMORY');

// Pragmas first: the authorizer of a write handle refuses every pragma.
const guarded = (db: DatabaseSync, { mode, busyMs, maxBytes, strict }: Guard): DatabaseSync => {
  db.exec(`PRAGMA busy_timeout = ${busyMs}`);
  memoryTemp(db, strict);
  if (maxBytes !== undefined && mode !== 'read') pageCap(db, maxBytes);
  (db as Partial<DatabaseSync>).enableDefensive?.(true);
  (db as Partial<DatabaseSync>).setAuthorizer?.((action, a1, a2) =>
    authorize(mode, action, a1, a2)
  );
  return db;
};

type Own = Omit<Guard, 'mode'> & { strict: boolean; limits?: OpenLimits };

// The daemon is the user's own machine: it migrates with no authorizer, and says so once per open.
const warnNoAuthorizer = (file: string) =>
  process.stderr.write(
    `${JSON.stringify({ level: 'warn', msg: 'migrations run with no authorizer: Node 24.10 or later has one', file })}\n`
  );

// A host that names the file (the data service) never runs a migration with no authorizer.
const openOwn = async (sqlite: Sqlite, file: string, own: Own, migrations: Migration[]) => {
  const { busyMs, maxBytes, strict, limits } = own;
  if (strict && migrations.length > 0 && !authorizerIn(sqlite))
    throw new SharedError('NO_AUTHORIZER', 'migrations need Node 24.10 or later');
  if (migrations.length > 0 && !authorizerIn(sqlite)) warnNoAuthorizer(file);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const db = new sqlite.DatabaseSync(file, limitsOf(limits));
  try {
    db.exec(`PRAGMA busy_timeout = ${busyMs}`);
    memoryTemp(db, strict);
    await withBusyRetry(() => db.exec('PRAGMA journal_mode = WAL'));
    // The size limit and defensive mode hold for the migrations too, not only for the open.
    if (maxBytes !== undefined) pageCap(db, maxBytes);
    (db as Partial<DatabaseSync>).enableDefensive?.(true);
    await migrateSqlite(db, migrations);
    return guarded(db, { busyMs, maxBytes, strict, mode: 'own' });
  } catch (err) {
    db.close();
    throw err;
  }
};

// A consumer never migrates: a missing or older file gets the owner's migrations first.
const ensureMigrated = async (sqlite: Sqlite, file: string, own: Own, migrations: Migration[]) => {
  if (existsSync(file)) {
    const probe = new sqlite.DatabaseSync(file, { readOnly: true, ...limitsOf(own.limits) });
    probe.exec(`PRAGMA busy_timeout = ${own.busyMs}`);
    const behind = userVersion(probe) < migrations.length;
    probe.close();
    if (!behind) return;
  }
  (await openOwn(sqlite, file, own, migrations)).close();
};

// The file of one named database: own migrates; read is read-only; write changes data, never schema.
export const openDatabase = async (input: OpenDatabaseInput): Promise<DatabaseHandle> => {
  if (input.type === 'postgres') return openPgliteDatabase(input);
  if (input.type === 'git') return openGitDatabase(input);
  const { mode, busyMs = BUSY_MS } = input;
  const file = input.file ?? databaseFile(input);
  if (!input.file) await moveLegacyDatabase(input);
  const sqlite = await loadSqlite();
  if (mode === 'write' && !authorizerIn(sqlite))
    throw new SharedError(
      'NO_AUTHORIZER',
      `database ${input.ownerId}.${input.name}: write needs Node 24.10 or later`
    );
  const { ownerDir, name, maxBytes, migrationsDir } = input;
  const own = { busyMs, maxBytes, strict: input.file !== undefined, limits: input.limits };
  const migrations = migrationsDir
    ? await migrationsIn(migrationsDir)
    : ownerDir === undefined
      ? []
      : await sqliteMigrations(ownerDir, name);
  if (mode === 'own') return databaseOf(await openOwn(sqlite, file, own, migrations), mode);
  await ensureMigrated(sqlite, file, own, migrations);
  const db = new sqlite.DatabaseSync(file, { readOnly: mode === 'read', ...limitsOf(own.limits) });
  return databaseOf(guarded(db, { mode, busyMs, maxBytes, strict: own.strict }), mode);
};
