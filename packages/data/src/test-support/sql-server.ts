import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ExecutorOf, processExecutor, startOn } from '@agentage/extension/internal';
import { type Log, type TestServer } from '@agentage/extension/internal';
import { dataApp, dataLog } from '../app.js';
import { type AuditStore } from '../audit.js';
import { configFromEnv, type DataConfig } from '../config.js';
import { parseDataFile } from '../data-file.js';
import { loadKeys, SERVICE_HEADER } from '../keys.js';
import { type GitParts } from '../git-start.js';
import { workerFlags } from '../memory-cap.js';
import { createSqlitePool, type PoolOptions } from '../sqlite-pool.js';
import { sqlitePath } from '../sqlite-path.js';
import { DATA_FILE, fixtureDir, KEYS } from './fixture.js';
import { keys, token } from './tokens.js';

// setAuthorizer is in node:sqlite from Node 24.10; CI's Node 24 leg must run these, never skip.
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
export const SQLITE_TESTS =
  process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1' || major > 24 || (major === 24 && minor >= 10);

export const WORKER = fileURLToPath(
  new URL('../../../extension/dist/database/db-worker.js', import.meta.url)
);
// The service's own start: jitless, under the default 208 MiB data cap.
export const worker: ExecutorOf = processExecutor(WORKER, workerFlags(64), 208);

type More = {
  pool?: Partial<PoolOptions>;
  config?: (c: DataConfig) => DataConfig;
  git?: Partial<GitParts>;
  audit?: AuditStore;
  log?: Log;
  // Another data.json of the shape of the fixture, for a test of a key of a database.
  file?: unknown;
};

// The data app on a free port with its own data folder and a pool of real worker processes.
export const sqlServer = async (more: More = {}) => {
  const base = configFromEnv(fixtureDir(more.file).env);
  const config = more.config?.(base) ?? base;
  const file = parseDataFile(JSON.stringify(more.file ?? DATA_FILE), 'data.json');
  const ring = await loadKeys(file, config);
  const pool = createSqlitePool({ executor: worker, ...more.pool });
  const log = more.log ?? dataLog('0.1.0');
  const app = dataApp(
    { config, file, ring, log },
    { keys, pool, git: more.git ?? {}, audit: more.audit }
  );
  const server = await startOn(app);
  const close = async () => (await server.close(), await pool.close());
  return { server, pool, dataDir: config.dataDir, close, deleting: app.deleting };
};

// The schema an owner's migrations would make (the migrate route is a later PR).
export const seed = (dataDir: string, sub: string, ext = 'notes') => {
  const file = sqlitePath(dataDir, { sub, ext, name: 'lite' });
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, body TEXT, raw BLOB)');
  db.close();
  return file;
};

export type Reply = { status: number; data: unknown; error: { code: string; message: string } };

export const sqlOn =
  (server: () => TestServer) =>
  async (auth: string, name: string, body: unknown, more = {}, key = KEYS.notes) => {
    const headers = { 'content-type': 'application/json', [SERVICE_HEADER]: key.service };
    const init = { method: 'POST', body: JSON.stringify(body) };
    const all = { ...headers, ...more, authorization: auth };
    const res = await server().fetch(`/v1/db/${name}/sql`, { ...init, headers: all });
    return { status: res.status, ...((await res.json()) as Omit<Reply, 'status'>) };
  };

export const as = (sub: string, verb = 'write', ext = 'notes') =>
  token({ sub, scope: `${ext}:${verb}` });

export const migrationDir = (dataDir: string, ext: string, name = 'lite') =>
  join(dataDir, '_migrations', ext, name);

// POST /v1/migrate/:name with a raw body and a key (the migrate key of notes by default).
export const migrateOn =
  (server: () => TestServer) =>
  async (name: string, body: unknown, key: string = KEYS.notes.migrate) => {
    const headers = {
      'content-type': 'application/json',
      connection: 'close',
      [SERVICE_HEADER]: key,
    };
    const init = { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) };
    const res = await server().fetch(`/v1/migrate/${name}`, { ...init, headers });
    return { status: res.status, ...((await res.json()) as Omit<Reply, 'status'>) };
  };
