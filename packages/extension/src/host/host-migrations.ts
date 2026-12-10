import { type HealthCheck } from '../health/health.js';
import { createLog, type Log } from '../log/log.js';
import { storeOf } from '../manifest/parts.js';
import { readManifest } from '../manifest/read-manifest.js';
import { type Env } from '../runtime/build-info.js';
import { KIT_MIGRATIONS } from '../store/kit-migrations.js';
import { migrate, storeMigrations, type MigrateResult } from '../store/migrations.js';
import { createStore, MIGRATE_TIMEOUTS } from '../store/store.js';
import { readStoreUrl, STORE_URL_FILE_ENV } from '../store/store-url.js';
import { type Store } from '../store/store.types.js';
import { migrateTargetOf, postPostgresMigrations, postSqliteMigrations } from './data-migrate.js';

const UNDEFINED_TABLE = '42P01';

// The kit's and the package's migration names the ledger does not hold yet.
export const pendingMigrations = async (store: Store, dir: string): Promise<string[]> => {
  const want = [...KIT_MIGRATIONS.map((m) => m.name), ...(await storeMigrations(dir))];
  try {
    const { rows } = await store.query<{ name: string }>('select name from _migrations');
    const done = new Set(rows.map((row) => row.name));
    return want.filter((name) => !done.has(name));
  } catch (err) {
    if ((err as { code?: unknown }).code === UNDEFINED_TABLE) return want;
    throw err;
  }
};

// checks["store:migrations"]: the serving host never migrates; ok once, it stays ok (one image, one set).
export const migrationsCheck = (
  store: Store,
  dir: string,
  log: Log,
  pendingIs: 'unavailable' | 'degraded' = 'unavailable'
): HealthCheck => {
  let applied = false;
  let warned = false;
  return async () => {
    if (applied) return 'ok';
    const pending = await pendingMigrations(store, dir);
    applied = pending.length === 0;
    if (!applied && !warned)
      log.warn('migrations not applied: run the migrate job', { pending: pending.join(', ') });
    warned ||= !applied;
    return applied ? 'ok' : pendingIs;
  };
};

// `main.js migrate`: the one container as a one-shot job; the URL is never printed. With the data names, the files of
// the own databases go to the data service, postgres first, and the line names them as `postgres` and `sqlite`.
export const migrateHost = async (
  env: Env,
  write = (line: string) => void process.stdout.write(line)
): Promise<MigrateResult | undefined> => {
  const dir = env['AGENTAGE_EXTENSION_DIR'] || process.cwd();
  const pkg = await readManifest(dir);
  const log = createLog({ extension: pkg.agentage.id, part: 'migrate', version: pkg.version });
  const data = await migrateTargetOf(env);
  const file = env[STORE_URL_FILE_ENV];
  // The data names alone make the job of a package with no postgres store; a postgres store needs its file.
  if (!file && (storeOf(pkg) === 'postgres' || !data))
    throw new Error(`migrate needs ${STORE_URL_FILE_ENV}`);
  const line: Record<string, unknown> = {};
  if (file && storeOf(pkg) === 'postgres') {
    const url = await readStoreUrl(file, 'postgres');
    const store = createStore({ AGENTAGE_STORE_URL: url }, log, MIGRATE_TIMEOUTS);
    try {
      Object.assign(line, await migrate(store, dir, log));
    } finally {
      await store.end();
    }
  } else if (file) log.info('no postgres store: nothing to migrate');
  // Postgres goes first: the service runs each file at once, and a refusal there leaves nothing stored.
  if (data) {
    line['postgres'] = await postPostgresMigrations(pkg, dir, data, log);
    line['sqlite'] = await postSqliteMigrations(pkg, dir, data, log);
  }
  if (!Object.keys(line).length) return undefined;
  write(`${JSON.stringify(line)}\n`);
  return 'migrations' in line ? (line as unknown as MigrateResult) : undefined;
};
