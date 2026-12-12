import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startOn, type TestServer } from '@agentage/extension/internal';
import { type AuditStore } from '../audit.js';
import { dataApp, dataLog } from '../app.js';
import { configFromEnv } from '../config.js';
import { parseDataFile } from '../data-file.js';
import { loadKeys, SERVICE_HEADER } from '../keys.js';
import { createPgDatabases, type PgDatabasesDeps } from '../pg-databases.js';
import { fileLogins } from '../pg-logins.js';
import { createSqlitePool } from '../sqlite-pool.js';
import { DATA_FILE, fixtureDir, KEYS } from './fixture.js';
import { pgFixture } from './postgres.js';
import { worker } from './sql-server.js';
import { keys } from './tokens.js';

// notes: one sqlite and one postgres database, the system grant; tasks: a global postgres one and a second one.
export const PG_DATA_FILE = {
  ...DATA_FILE,
  services: {
    notes: { ext: 'notes', databases: { lite: {}, pg: { type: 'postgres' } }, system: true },
    tasks: {
      ext: 'tasks',
      databases: { gpg: { type: 'postgres', global: true }, pg2: { type: 'postgres' } },
      system: true,
    },
  },
};

// The estate mounts of the notes service, as files: the owner URL, the app and guard passwords; with
// admin, the password of the admin login too (the fixture makes it with the password x).
export const pgSecrets = (ownerUrl: string, admin?: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-secrets-'));
  for (const sub of ['owner', 'app']) mkdirSync(join(dir, sub));
  writeFileSync(join(dir, 'owner', 'notes'), `${ownerUrl}\n`);
  writeFileSync(join(dir, 'app', 'notes'), 'a\n');
  writeFileSync(join(dir, 'guard'), 'g');
  if (admin !== undefined) {
    mkdirSync(join(dir, 'admin'));
    writeFileSync(join(dir, 'admin', 'notes'), `${admin}\n`);
  }
  return dir;
};

type More = Partial<Pick<PgDatabasesDeps, 'max' | 'callMs' | 'recheckMs'>> & {
  bare?: boolean;
  audit?: AuditStore;
  // The password of the admin login of the notes service: the admin door is on.
  admin?: string;
};

// The data app with a real postgres fixture (read through fileLogins) and real sqlite workers.
export const pgServer = async (more: More = {}) => {
  const { bare, audit, admin, ...limits } = more;
  const fx = await pgFixture(5, undefined, bare);
  const env = { ...fixtureDir(PG_DATA_FILE).env, AGENTAGE_DATA_PG_MIGRATE: 'on' };
  const config = configFromEnv(env);
  const file = parseDataFile(JSON.stringify(PG_DATA_FILE), 'data.json');
  const ring = await loadKeys(file, config);
  const log = dataLog('0.1.0');
  const secrets = pgSecrets(fx.ownerUrl, admin);
  const postgres = createPgDatabases({ logins: fileLogins(secrets), log, ...limits });
  const pool = createSqlitePool({ executor: worker });
  const app = dataApp({ config, file, ring, log }, { keys, pool, postgres, audit });
  const server: TestServer = await startOn(app);
  const close = async () => {
    await server.close();
    await Promise.all([pool.close(), postgres.end()]);
    await fx.drop();
  };
  return {
    server,
    fx,
    postgres,
    secrets,
    env,
    dataDir: config.dataDir,
    deleting: app.deleting,
    close,
  };
};

// POST /v1/migrate/pg of the notes service with its migrate key: the status and the reply.
export const migrateOn = async (server: TestServer, files: unknown[]) => {
  const headers = { 'content-type': 'application/json', [SERVICE_HEADER]: KEYS.notes.migrate };
  const res = await server.fetch('/v1/migrate/pg', {
    method: 'POST',
    headers,
    body: JSON.stringify({ files }),
  });
  const reply = (await res.json()) as { error?: { code: string; message: string } };
  return { status: res.status, ...reply };
};
