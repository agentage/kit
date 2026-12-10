// The open sequence of a local postgres database on PGlite: the roles, the lockdown, the ledger and the rule
// of the cloud, the pending files, then a session as the app role. The boot role of PGlite has the part of the
// guard.
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_DIR_LOCKED, lockDataDir } from '../host/data-lock.js';
import { SharedError } from '../shared/shared-error.js';
import { type DatabaseMode } from '../shared/shared.types.js';
import { checkDataVersion, engineMajor } from '../store/pglite-version.js';
import { loadPglite } from '../store/pglite-store.js';
import { type DatabasePlace, postgresDir } from './database-path.js';
import { lockdownSql } from './pg-lockdown.js';
import {
  ledgerSql,
  type MigrationFile,
  MIGRATION_SETTING,
  migrationRunSql,
  pendingOf,
  shaOf,
} from './pg-ledger.js';
import { CALLER_SETTING, ownTables } from './pg-rule.js';
import { pgErrorOf, type PgRow } from './pg-statement.js';
import { postgresMigrations } from './sqlite-migrate.js';

export interface PgliteInput extends DatabasePlace {
  // The owner's package folder: migrations/postgres/<name>/ run on an open; its PGlite is a second copy.
  ownerDir?: string;
  mode: DatabaseMode;
  // How long the open waits for the folder that a handle of another process is still closing.
  busyMs?: number;
}

export type Parsers = Record<number, (text: string) => unknown>;
export interface Answer<R> {
  rows: R[];
  command: string;
  rowCount?: number;
}
// The part of PGlite the kit uses, as types of its own: a hosted copy of another minor still fits.
export interface Runner {
  query<R = PgRow>(
    text: string,
    params?: unknown[],
    options?: { parsers: Parsers }
  ): Promise<Answer<R>>;
  exec(text: string): Promise<unknown>;
}
export interface Pglite extends Runner {
  transaction<T>(fn: (tx: Runner) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export type PgliteModule = { PGlite: new (dataDir?: string) => Pglite };

// The roles of the cloud by local names; the admin one is in the rule's text and never signs in.
export const ROLES = {
  owner: 'agentage_local_owner',
  app: 'agentage_local_app',
  admin: 'agentage_local_admin',
};

const BUSY_MS = 5_000;
const RETRY_MS = 100;
const NO_LOGIN = 'nosuperuser nocreaterole nocreatedb noreplication nobypassrls nologin noinherit';

// The objects of the guard in the cloud (data guard-install): the owner reads the ledger, and never writes it.
const SETUP = [
  'create schema agentage',
  'revoke all on schema agentage from public',
  `grant usage on schema agentage to ${ROLES.owner}, ${ROLES.app}, ${ROLES.admin}`,
  'create table agentage.migrations (name text primary key, sha256 text not null,\n    applied_at timestamptz not null default now())',
  `revoke all on agentage.migrations from public, ${ROLES.owner}`,
  `grant select on agentage.migrations to ${ROLES.owner}`,
  // Without the signature of the cloud: the value is the caller itself, set by the handle.
  `create function agentage.caller() returns text language sql stable as $$ select nullif(current_setting('${CALLER_SETTING}', true), '') $$`,
  'revoke all on function agentage.caller() from public',
  `grant execute on function agentage.caller() to ${ROLES.owner}, ${ROLES.app}, ${ROLES.admin}`,
];

// The text forms of the cloud's connections, and the path of a file there.
const TEXT_FORMS = [
  "set timezone = 'UTC'",
  "set datestyle = 'ISO, YMD'",
  "set intervalstyle = 'iso_8601'",
];
const FILE_SETTINGS = `select pg_catalog.set_config('${MIGRATION_SETTING}', $1, true),
  pg_catalog.set_config('search_path', '"$user", public', true)`;

export const load = async (from?: string): Promise<PgliteModule> => {
  try {
    return (await loadPglite(from)) as unknown as PgliteModule;
  } catch (err) {
    throw new SharedError('UNAVAILABLE', (err as Error).message);
  }
};

// PGlite is one connection on one folder: a second process on it would corrupt it. The lock of the host store
// holds the pid; a holder that is still closing is waited for, then the open is BUSY.
const lockFolder = async (dir: string, ms: number): Promise<() => Promise<void>> => {
  const until = Date.now() + ms;
  for (;;) {
    try {
      return await lockDataDir(dir);
    } catch (err) {
      const { code, message } = err as { code?: unknown; message?: string };
      if (code !== DATA_DIR_LOCKED) throw err;
      if (Date.now() >= until)
        throw new SharedError(
          'BUSY',
          `database folder ${dir}: ${message ?? 'is open in another process'}`
        );
      await sleep(RETRY_MS);
    }
  }
};

// Once by data folder, and again at no cost: the roles (they belong to the folder), the owner's CREATE on
// public, no temp table for the app, and the lockdown of the cloud.
const boot = async (db: Pglite): Promise<void> => {
  const names = (
    await db.query<{ rolname: string }>('select rolname::text from pg_catalog.pg_roles')
  ).rows.map((r) => r.rolname);
  for (const role of Object.values(ROLES))
    if (!names.includes(role)) await db.exec(`create role ${role} ${NO_LOGIN}`);
  const at = (
    await db.query<{ name: string; who: string }>(
      'select current_database()::text as name, session_user::text as who'
    )
  ).rows[0];
  if (!at) throw new SharedError('UNAVAILABLE', 'PGlite names no database and no session user');
  const name = `"${at.name.replaceAll('"', '""')}"`;
  await db.exec(`grant usage, create on schema public to ${ROLES.owner}`);
  await db.exec(`revoke temp on database ${name} from public, ${ROLES.app}`);
  for (const sql of lockdownSql(ROLES.owner, at.who)) await db.exec(sql);
};

// One file in one transaction: as the owner the file and the rule on every table, then the ledger row as the
// boot role, as the guard writes it in the cloud.
const applyOne = async (db: Pglite, file: MigrationFile): Promise<void> => {
  try {
    await db.transaction(async (tx) => {
      await tx.query(`set local role ${ROLES.owner}`);
      await tx.query(FILE_SETTINGS, [file.sql]);
      await tx.query(migrationRunSql);
      // The file may change its path: the statements of the rule run under the catalog again.
      await tx.query('set local search_path = pg_catalog, pg_temp');
      await ownTables(tx, ROLES);
      await tx.query('reset role');
      await tx.query(ledgerSql, [file.name, shaOf(file.sql)]);
    });
  } catch (err) {
    const { code, message } = pgErrorOf(err);
    throw new SharedError(code, `postgres migration ${file.name}: ${message}`);
  }
};

// A prepared instance: the caller serves the calls of the handle, and ends it with end().
export interface Prepared {
  db: Pglite;
  // Ends PGlite, then frees the folder: it is free only after PGlite stopped writing in it.
  end(): Promise<void>;
}

// Locks the folder, opens PGlite in it, and runs everything an open runs. The session is the app role after it.
export const openPrepared = async (input: PgliteInput): Promise<Prepared> => {
  const dir = postgresDir(input);
  const { PGlite } = await load(input.ownerDir);
  try {
    checkDataVersion(dir, engineMajor(input.ownerDir));
  } catch (err) {
    throw new SharedError('UNAVAILABLE', (err as Error).message);
  }
  // The folder itself is PGlite's to make; the lock sits beside it.
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 });
  const release = await lockFolder(dir, input.busyMs ?? BUSY_MS);
  const db = new PGlite(dir);
  const end = async () => {
    await db.close().catch(() => undefined);
    await release();
  };
  try {
    await boot(db);
    for (const sql of TEXT_FORMS) await db.exec(sql);
    const present = (
      await db.query<{ present: boolean }>('select to_regclass($1) is not null as present', [
        'agentage.migrations',
      ])
    ).rows[0]?.present;
    if (!present) for (const sql of SETUP) await db.exec(sql);
    const files =
      input.ownerDir === undefined ? [] : await postgresMigrations(input.ownerDir, input.name);
    const done = new Map(
      (
        await db.query<{ name: string; sha256: string }>(
          'select name, sha256 from agentage.migrations'
        )
      ).rows.map((r) => [r.name, r.sha256])
    );
    for (const file of pendingOf(files, done)) await applyOne(db, file);
    // No setting a file left holds for the calls.
    await db.exec('reset all');
    for (const sql of TEXT_FORMS) await db.exec(sql);
    await db.query(`set session authorization ${ROLES.app}`);
    return { db, end };
  } catch (err) {
    await end();
    throw err;
  }
};
