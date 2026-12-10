#!/usr/bin/env node
import {
  migrateTargetOf,
  postPostgresMigrations,
  postSqliteMigrations,
} from '../host/data-migrate.js';
import { createLog } from '../log/log.js';
import { storeOf } from '../manifest/parts.js';
import { readManifest } from '../manifest/read-manifest.js';
import { migrate } from './migrations.js';
import { createStore, MIGRATE_TIMEOUTS } from './store.js';
import { STORE_URL_FILE_ENV } from './store-url.js';

// The api image's migrate job (`node dist/store/migrate.js`); lines before the manifest read 'unknown'.
// The summary line holds the store result, `postgres`: the databases whose files the data service ran, and `sqlite`:
// the databases whose files it keeps.
let log = createLog({ extension: 'unknown', part: 'migrate' });
try {
  const pkg = await readManifest(process.cwd());
  log = createLog({ extension: pkg.agentage.id, part: 'migrate', version: pkg.version });
  const data = await migrateTargetOf(process.env);
  // The data names alone make the job of a package with no postgres store; a postgres store needs its file.
  if (!process.env[STORE_URL_FILE_ENV] && data && storeOf(pkg) === 'postgres')
    throw new Error(`migrate needs ${STORE_URL_FILE_ENV}`);
  const line: Record<string, unknown> = {};
  // With no store file, the data names alone make the job; with neither, the store says what is missing.
  if (process.env[STORE_URL_FILE_ENV] || !data) {
    const store = createStore(process.env, log, MIGRATE_TIMEOUTS);
    Object.assign(line, await migrate(store, process.cwd(), log));
    await store.end();
  }
  // Postgres goes first: the service runs each file at once, and a refusal there leaves nothing stored.
  if (data) {
    line['postgres'] = await postPostgresMigrations(pkg, process.cwd(), data, log);
    line['sqlite'] = await postSqliteMigrations(pkg, process.cwd(), data, log);
  }
  process.stdout.write(`${JSON.stringify(line)}\n`);
} catch (err) {
  log.error(err);
  process.exit(1);
}
