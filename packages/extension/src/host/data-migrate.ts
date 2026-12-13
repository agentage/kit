// The migrate job of a package with a cloud database (spec 8.4 and 9): it posts the files of each own database to the
// data service of its app host. A SQLite set is kept under _migrations/<ext>/<name>/ and runs when a user's file opens
// next. A postgres set runs at once, as the owner role. The job alone holds the migrate key; the serving service never
// does.
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import {
  type Migration,
  postgresMigrations,
  sqliteMigrations,
} from '../database/sqlite-migrate.js';
import { type Log } from '../log/log.js';
import { type Env } from '../runtime/build-info.js';
import { databaseTypeOf, isGlobalDatabase, isSystemExtension } from '../shared/declared.js';
import { DATA_ENV, dataKeyIn, dataUrlOf, SERVICE_HEADER } from './data-databases.js';

// The file that holds the migrate key of the service (estate docs/apphosts.md, "Router key" beside it).
export const MIGRATE_KEY_ENV = 'AGENTAGE_DATA_MIGRATE_KEY_FILE';
// Above the wait of the service: it runs a set on an empty database before it keeps it.
export const MIGRATE_WAIT_MS = 60_000;
// A postgres set runs for real: the service gives each file 5 minutes, one file at a time (its MIGRATE_MS).
export const PG_FILE_WAIT_MS = 300_000;

export interface MigrateTarget {
  url: string;
  migrateKey: string;
  fetch?: typeof fetch;
}

type Envelope = { success?: unknown; error?: { code?: string; message?: string } };

// Both data names: this job posts to the service. One alone stops the job. None: no cloud database is served.
export const migrateTargetOf = async (env: Env): Promise<MigrateTarget | undefined> => {
  const [url, file] = [env[DATA_ENV.url], env[MIGRATE_KEY_ENV]];
  if (!url && !file) return undefined;
  if (!url || !file)
    throw new Error(`${DATA_ENV.url} and ${MIGRATE_KEY_ENV} are set together or not at all`);
  return { url: dataUrlOf(url), migrateKey: await dataKeyIn(file, MIGRATE_KEY_ENV) };
};

// The own databases of the package in the cloud, by engine. A used name (with a dot) stays out, and a global
// one too, but a global sqlite one of a system extension (the data service serves it).
const ownOf = (pkg: ExtensionPackage, engine: 'sqlite' | 'postgres'): string[] =>
  Object.keys(pkg.agentage.databases ?? {}).filter((name) => {
    if (name.includes('.')) return false;
    const entry = pkg.agentage.databases?.[name];
    if (!entry || databaseTypeOf(entry, 'cloud') !== engine) return false;
    return !isGlobalDatabase(entry) || (engine === 'sqlite' && isSystemExtension(pkg.agentage));
  });

// One post; the messages name the route and never the key. `waitMs` covers what the service runs for this post.
const post = async (
  target: MigrateTarget,
  route: string,
  init: RequestInit,
  waitMs: number = MIGRATE_WAIT_MS
): Promise<Response> => {
  try {
    return await (target.fetch ?? fetch)(`${target.url}${route}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(waitMs),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError')
      throw new Error(`POST ${route}: no answer in ${waitMs} ms`);
    throw new Error(`POST ${route}: the data service is not reachable`);
  }
};

// The whole set of one database goes in one post. The messages name the route and never the key.
const postSet = async (
  name: string,
  files: Migration[],
  target: MigrateTarget,
  waitMs?: number
): Promise<void> => {
  const route = `/v1/migrate/${encodeURIComponent(name)}`;
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json', [SERVICE_HEADER]: target.migrateKey },
    body: JSON.stringify({ files }),
  };
  const res = await post(target, route, init, waitMs);
  const body = (await res.json().catch(() => ({}))) as Envelope;
  if (!res.ok || body.success !== true) {
    const { code, message } = body.error ?? {};
    throw new Error(
      `database ${name}: POST ${route} answered ${res.status}${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}`
    );
  }
};

// The names of the databases that were posted, in the order of the manifest. A database with no file is not posted:
// the service keeps a set of one file or more. A refusal stops the job at that database. `waitOf` gives the wait of
// a post from the count of its files; with none, the wait of a set that the service only checks.
const postEach = async (
  names: string[],
  read: (name: string) => Promise<Migration[]>,
  target: MigrateTarget,
  log: Log,
  said: string,
  waitOf?: (files: number) => number
): Promise<string[]> => {
  const posted: string[] = [];
  for (const name of names) {
    const files = await read(name);
    if (!files.length) continue;
    await postSet(name, files, target, waitOf?.(files.length));
    log.info(said, { database: name, files: files.length });
    posted.push(name);
  }
  return posted;
};

// The names of the SQLite databases whose files the service keeps. A stored file is final: the service answers 409
// for a change, and the job stops there.
export const postSqliteMigrations = (
  pkg: ExtensionPackage,
  dir: string,
  target: MigrateTarget,
  log: Log
): Promise<string[]> =>
  postEach(
    ownOf(pkg, 'sqlite'),
    (name) => sqliteMigrations(dir, name),
    target,
    log,
    'sqlite migrations stored in the data service'
  );

// The names of the postgres databases whose files the service ran, each file in one transaction. A failing file
// stops the job there: its transaction rolls back, the files before it stay applied, and no next database is posted.
// The wait covers the run: 60 s and 5 minutes for each file of the set.
export const postPostgresMigrations = (
  pkg: ExtensionPackage,
  dir: string,
  target: MigrateTarget,
  log: Log
): Promise<string[]> =>
  postEach(
    ownOf(pkg, 'postgres'),
    (name) => postgresMigrations(dir, name),
    target,
    log,
    'postgres migrations run by the data service',
    (files) => MIGRATE_WAIT_MS + files * PG_FILE_WAIT_MS
  );
