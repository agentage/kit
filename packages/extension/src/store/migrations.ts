import { type Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { messageOf, type Log } from '../log/log.js';
import { KIT_MIGRATIONS, KIT_PREFIX, KIT_TABLES } from './kit-migrations.js';
import { type Store } from './store.types.js';

const SQL_FILE = /^[0-9]{3}-[a-z0-9-]+\.sql$/;

export interface MigrateResult {
  migrations: number;
  applied: number;
  seeds: number;
  // Seed files a run before this one applied: `up` says "already applied" on a kept store.
  seedsBefore: number;
}

// Filename order; anything else in the folder is refused, so a typo never silently skips a file.
// `reserved` names sub-folders that belong to another reader: only a directory of such a name is skipped.
export const sqlFiles = async (dir: string, reserved?: string[]): Promise<string[]> => {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const names = entries
    .filter((entry) => !(reserved?.includes(entry.name) && entry.isDirectory()))
    .map((entry) => entry.name);
  const bad = names.filter((name) => !SQL_FILE.test(name));
  if (bad.length > 0) throw new Error(`${dir}: not NNN-name.sql: ${bad.join(', ')}`);
  return names.sort();
};

// The folders of the ctx.db() databases of a package in migrations/: another reader's, the host's store skips them.
const DATABASES = ['sqlite', 'postgres'];

// The postgres store files of a package: migrations/ holds migrations/<engine>/<name>/ of ctx.db() too.
export const storeMigrations = (dir: string): Promise<string[]> =>
  sqlFiles(join(dir, 'migrations'), DATABASES);

const LEDGER = `create table if not exists _migrations (
  name text primary key,
  applied_at timestamptz not null default now()
)`;

const SEED = 'seed:';
// Written by the first run on an empty store, removed once the seeds ran: a failed first run still seeds later.
const SEEDS_OWED = 'seeds:owed';

// Tables other than the kit's own: a store holding any (a restored dump) never gets the seeds.
const USER_TABLES = `select count(*)::int as n from information_schema.tables
  where table_schema not in ('pg_catalog', 'information_schema')
  and table_name not in (${KIT_TABLES.map((name) => `'${name}'`).join(', ')})`;

// Kit rows alone leave a store empty: an extension that adds its first migration later still seeds.
const isEmpty = async (store: Store, done: Set<string>): Promise<boolean> =>
  [...done].every((name) => name.startsWith(KIT_PREFIX)) &&
  ((await store.query<{ n: number }>(USER_TABLES)).rows[0]?.n ?? 0) === 0;

const appliedNames = async (store: Store): Promise<Set<string>> => {
  await store.query(LEDGER);
  const { rows } = await store.query<{ name: string }>('select name from _migrations');
  return new Set(rows.map((row) => row.name));
};

// One string, one round trip: the file and its ledger row commit together or not at all.
const applySql = async (store: Store, sql: string, name: string): Promise<void> => {
  try {
    await store.query(
      `begin;\n${sql}\n;insert into _migrations (name) values ('${name}');\ncommit;`
    );
  } catch (err) {
    await store.query('rollback').catch(() => undefined);
    const kind = name.startsWith(SEED) ? 'seed' : 'migration';
    throw new Error(`${kind} ${name.replace(SEED, '')} failed: ${messageOf(err)}`, { cause: err });
  }
};

const applyAll = async (store: Store, dir: string, prefix: string, done: Set<string>) => {
  let count = 0;
  for (const file of await sqlFiles(dir, prefix === '' ? DATABASES : undefined)) {
    const name = `${prefix}${file}`;
    if (done.has(name)) continue;
    await applySql(store, await readFile(join(dir, file), 'utf8'), name);
    count += 1;
  }
  return count;
};

const applyKit = async (store: Store, done: Set<string>): Promise<void> => {
  for (const { name, sql } of KIT_MIGRATIONS) if (!done.has(name)) await applySql(store, sql, name);
};

const seedOnce = async (store: Store, dir: string, done: Set<string>): Promise<number> => {
  const seeds = await applyAll(store, join(dir, 'seeds'), SEED, done);
  await store.query(`delete from _migrations where name = '${SEEDS_OWED}'`);
  return seeds;
};

// The kit's migrations, then the extension's in order, each once; seeds once, only on a store with no ledger row and no user table.
export const migrate = async (store: Store, dir: string, log: Log): Promise<MigrateResult> => {
  const done = await appliedNames(store);
  const empty = await isEmpty(store, done);
  if (empty) await store.query(`insert into _migrations (name) values ('${SEEDS_OWED}')`);
  const owed = empty || done.has(SEEDS_OWED);
  await applyKit(store, done);
  const migrations = (await storeMigrations(dir)).length;
  const applied = await applyAll(store, join(dir, 'migrations'), '', done);
  const seeds = owed ? await seedOnce(store, dir, done) : 0;
  const seedsBefore = [...done].filter((name) => name.startsWith(SEED)).length;
  const result = { migrations, applied, seeds, seedsBefore };
  log.info('migrated', { ...result });
  return result;
};
