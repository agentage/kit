// The migrate job of a package with a cloud SQLite database (spec 9): it posts the files of each own database to the
// data service of its app host. The service keeps them under _migrations/<ext>/<name>/ and runs the pending ones when
// a user's file opens next. The job alone holds the migrate key; the serving service never does.
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { sqliteMigrations } from '../database/sqlite-migrate.js';
import { type Log } from '../log/log.js';
import { type Env } from '../runtime/build-info.js';
import { databaseTypeOf, isGlobalDatabase } from '../shared/declared.js';
import { DATA_ENV, dataKeyIn, dataUrlOf, SERVICE_HEADER } from './data-databases.js';

// The file that holds the migrate key of the service (estate docs/apphosts.md, "Router key" beside it).
export const MIGRATE_KEY_ENV = 'AGENTAGE_DATA_MIGRATE_KEY_FILE';
// Above the wait of the service: it runs a set on an empty database before it keeps it.
export const MIGRATE_WAIT_MS = 60_000;

export interface MigrateTarget {
  url: string;
  migrateKey: string;
  fetch?: typeof fetch;
}

type Envelope = { success?: unknown; error?: { code?: string; message?: string } };

// Both data names: this job posts to the service. One alone stops the job. None: no cloud SQLite database is served.
export const migrateTargetOf = async (env: Env): Promise<MigrateTarget | undefined> => {
  const [url, file] = [env[DATA_ENV.url], env[MIGRATE_KEY_ENV]];
  if (!url && !file) return undefined;
  if (!url || !file)
    throw new Error(`${DATA_ENV.url} and ${MIGRATE_KEY_ENV} are set together or not at all`);
  return { url: dataUrlOf(url), migrateKey: await dataKeyIn(file, MIGRATE_KEY_ENV) };
};

// The own SQLite databases of the package: a shared or a global one, postgres and git are not posted here.
const ownSqlite = (pkg: ExtensionPackage): string[] =>
  Object.keys(pkg.agentage.databases ?? {}).filter((name) => {
    if (name.includes('.')) return false;
    const entry = pkg.agentage.databases?.[name];
    return !!entry && !isGlobalDatabase(entry) && databaseTypeOf(entry, 'cloud') === 'sqlite';
  });

// One post; the messages name the route and never the key.
const post = async (target: MigrateTarget, route: string, init: RequestInit): Promise<Response> => {
  try {
    return await (target.fetch ?? fetch)(`${target.url}${route}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(MIGRATE_WAIT_MS),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError')
      throw new Error(`POST ${route}: no answer in ${MIGRATE_WAIT_MS} ms`);
    throw new Error(`POST ${route}: the data service is not reachable`);
  }
};

// The names of the databases whose files the service keeps. A database with no file is not posted: the service keeps
// a set of one file or more. A stored file is final: the service answers 409 for a change, and the job stops there.
export const postSqliteMigrations = async (
  pkg: ExtensionPackage,
  dir: string,
  target: MigrateTarget,
  log: Log
): Promise<string[]> => {
  const posted: string[] = [];
  for (const name of ownSqlite(pkg)) {
    const files = await sqliteMigrations(dir, name);
    if (!files.length) continue;
    const route = `/v1/migrate/${encodeURIComponent(name)}`;
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SERVICE_HEADER]: target.migrateKey },
      body: JSON.stringify({ files }),
    };
    const res = await post(target, route, init);
    const body = (await res.json().catch(() => ({}))) as Envelope;
    if (!res.ok || body.success !== true) {
      const { code, message } = body.error ?? {};
      throw new Error(
        `database ${name}: POST ${route} answered ${res.status}${code ? ` ${code}` : ''}${message ? `: ${message}` : ''}`
      );
    }
    log.info('sqlite migrations stored in the data service', {
      database: name,
      files: files.length,
    });
    posted.push(name);
  }
  return posted;
};
