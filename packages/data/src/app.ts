import { readFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import { join } from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import * as kit from '@agentage/extension/internal';
import { configFromEnv, type DataConfig, type Env, FILE_MB } from './config.js';
import { type AuditStore, NO_AUDIT_STORE, pgAudit } from './audit.js';
import { createBodyBudget } from './body-budget.js';
import { createDeleting, type Deleting } from './deleting.js';
import { type DataFile, parseDataFile } from './data-file.js';
import { type KeyRing, loadKeys } from './keys.js';
import { SERVICE_LIMITS } from './limits.js';
import { capHolds, executorOf } from './memory-cap.js';
import { createReplyGate } from './reply-gate.js';
import { UNWATCHED } from './memory-watch.js';
import { migrateRoute } from './migrate-route.js';
import { cleanStages } from './migration-store.js';
import { gitOf, type GitParts } from './git-start.js';
import { hardenServer } from './server-limits.js';
import { sqlRoute } from './sql-route.js';
import { sqliteMigrate } from './sqlite-migrate-route.js';
import { createSqlitePool, type SqlitePool } from './sqlite-pool.js';
import { type UserTokenDeps } from './user-token.js';
import { createPgDatabases, type PgDatabases } from './pg-databases.js';
import { listenOps } from './ops-socket.js';
import { fileLogins } from './pg-logins.js';
import { pgMigrate } from './pg-migrate-route.js';
import { pgAnswer, pgHealth } from './pg-route.js';

export type DataParts = { config: DataConfig; file: DataFile; ring: KeyRing; log: kit.Log };
type Tokens = Pick<UserTokenDeps, 'keys'> & {
  pool?: SqlitePool;
  guards?: () => Promise<boolean>;
  // With none, a postgres name goes to the sqlite path and is UNDECLARED there.
  postgres?: PgDatabases;
  git?: Partial<GitParts>;
  // With none, every admin call is refused: no record, no read.
  audit?: AuditStore;
};
export type DataServer = Server & { endStores: () => Promise<void> };

const poolOf = (config: DataConfig, extensions: number): SqlitePool =>
  createSqlitePool({
    extensions,
    maxProcs: config.sqlite.processes,
    rssBytes: (config.sqlite.capMb + FILE_MB) * 2 ** 20,
    executor: executorOf(config),
    ...(config.sqlite.noCap && { status: () => UNWATCHED }),
  });

// The kernel cap is the first memory bound: with none, SQLite is not served.
const guardsFound = async (config: DataConfig) =>
  (await capHolds(config)) &&
  (await kit.hasAuthorizer()) &&
  (await kit.hasLengthLimit(SERVICE_LIMITS));

export const dataLog = (version: string): kit.Log =>
  kit.createLog({ extension: 'data', part: 'api', version });

// Server to server only: no CORS header, no cookie, no page. /health names it as a kit part.
// The app also carries the users that are being deleted: the ops socket (startData) and the routes share it.
export const dataApp = ({ config, file, ring, log }: DataParts, deps: Tokens): DataApp => {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet(), kit.agcidMiddleware);
  const { version, build } = config;
  const checks = deps.postgres ? { checks: { postgres: pgHealth(deps.postgres) } } : {};
  app.get(
    '/health',
    kit.createHealthHandler({ extension: 'data', part: 'api', version, build, log, ...checks })
  );
  app.use(kit.requestLine(log, () => undefined));
  const tokens = { issuer: config.issuer, audience: config.audience, keys: deps.keys };
  const pool =
    deps.pool ?? poolOf(config, new Set(Object.values(file.services).map((s) => s.ext)).size);
  const found = guardsFound(config);
  const guards = deps.guards ?? (() => found);
  const { dataDir, sqlite } = config;
  const { limits } = config;
  const budget = createBodyBudget(limits.bodyBytes);
  const replies = createReplyGate(limits.replyBytes);
  const doors = { audit: deps.audit ?? NO_AUDIT_STORE, log, fileBytes: sqlite.fileBytes };
  const deleting = createDeleting(pool, dataDir);
  const sql = { dataDir, file, ring, tokens, pool, guards, ...doors, deleting };
  const postgres =
    deps.postgres &&
    pgAnswer({
      file,
      postgres: deps.postgres,
      audit: doors.audit,
      log: doors.log,
      deleting,
      replies,
    });
  const body = { budget, bodyMs: limits.bodyMs };
  app.post('/v1/db/:name/sql', ...sqlRoute({ ...sql, ...body, replies, postgres }));
  const pg =
    deps.postgres && config.pgMigrate ? pgMigrate({ postgres: deps.postgres, file }) : undefined;
  const migrate = { file, ring, sqlite: sqliteMigrate({ ...sql, ...body }), postgres: pg };
  app.post('/v1/migrate/:name', ...migrateRoute(migrate));
  app.use('/v1/git', gitOf({ config, file, ring, log }, tokens, deps.git, doors.audit, deleting));
  app.use(kit.notFound, kit.errorHandler(log));
  return Object.assign(app, { deleting });
};

export type DataApp = Express & { deleting: Deleting };

// Settings, data.json and every key are read before the port opens: a bad one never listens.
export const startData = async (env: Env, log?: kit.Log): Promise<DataServer> => {
  const config = configFromEnv(env);
  if (!(await capHolds(config)))
    throw new Error(
      'no kernel memory cap (RLIMIT_DATA) for SQLite: the data service runs on Linux only'
    );
  const used = log ?? dataLog(config.version);
  // A crash can leave a staging folder of a migration store. No migration runs at a start, so it goes now.
  const { removed, failed } = await cleanStages(config.dataDir);
  if (removed.length) used.info('staging folders of migrations removed', { count: removed.length });
  if (failed.length)
    used.warn('staging folders of migrations were not cleaned', { folders: failed });
  const file = parseDataFile(await readFile(config.dataFile, 'utf8'), config.dataFile);
  const ring = await loadKeys(file, config);
  const { keys } = kit.remoteKeys(config.issuer);
  const postgres = createPgDatabases({
    logins: fileLogins(config.secretsDir, used),
    log: used,
  });
  const audit = pgAudit(join(config.secretsDir, 'audit'), used);
  const app = dataApp({ config, file, ring, log: used }, { keys, postgres, audit });
  const stopOps = await listenOps(config.opsSocket, app.deleting, used);
  const server = await kit.listen(app, config.port, '0.0.0.0');
  hardenServer(server, config);
  return Object.assign(server, {
    endStores: async () => {
      await stopOps();
      await postgres.end();
    },
  });
};
