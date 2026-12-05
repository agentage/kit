import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import express, { type Express } from 'express';
import helmet from 'helmet';
import * as kit from '@agentage/extension/internal';
import { configFromEnv, type DataConfig, type Env } from './config.js';
import { type DataFile, parseDataFile } from './data-file.js';
import { type KeyRing, loadKeys } from './keys.js';
import { SERVICE_LIMITS } from './limits.js';
import { sqlRoute } from './sql-route.js';
import { createSqlitePool, type SqlitePool } from './sqlite-pool.js';
import { type UserTokenDeps } from './user-token.js';

export type DataParts = { config: DataConfig; file: DataFile; ring: KeyRing; log: kit.Log };
type Tokens = Pick<UserTokenDeps, 'keys'> & {
  pool?: SqlitePool;
  guards?: () => Promise<boolean>;
};

const poolOf = ({ sqlite }: DataConfig): SqlitePool =>
  createSqlitePool({
    maxProcs: sqlite.processes,
    rssBytes: sqlite.rssMb * 2 ** 20,
    executor: kit.processExecutor(kit.DB_WORKER, [`--max-old-space-size=${sqlite.heapMb}`]),
  });

// Memory of a worker is read from /proc: with none (not Linux) SQLite is not served.
export const hasProc = ({ sqlite }: DataConfig): boolean =>
  sqlite.noProc || existsSync('/proc/self/status');

const guardsFound = async (config: DataConfig) =>
  hasProc(config) && (await kit.hasAuthorizer()) && (await kit.hasLengthLimit(SERVICE_LIMITS));

export const dataLog = (version: string): kit.Log =>
  kit.createLog({ extension: 'data', part: 'api', version });

// Server to server only: no CORS header, no cookie, no page. /health names it as a kit part.
export const dataApp = ({ config, file, ring, log }: DataParts, deps: Tokens): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet(), kit.agcidMiddleware);
  const { version, build } = config;
  app.get(
    '/health',
    kit.createHealthHandler({ extension: 'data', part: 'api', version, build, log })
  );
  app.use(kit.requestLine(log, () => undefined));
  const tokens = { issuer: config.issuer, audience: config.audience, keys: deps.keys };
  const pool = deps.pool ?? poolOf(config);
  const found = guardsFound(config);
  const guards = deps.guards ?? (() => found);
  const { dataDir, sqlite } = config;
  const sql = { dataDir, file, ring, tokens, pool, guards, fileBytes: sqlite.fileBytes };
  app.post('/v1/db/:name/sql', ...sqlRoute(sql));
  app.use(kit.notFound, kit.errorHandler(log));
  return app;
};

// Settings, data.json and every key are read before the port opens: a bad one never listens.
export const startData = async (env: Env, log?: kit.Log): Promise<Server> => {
  const config = configFromEnv(env);
  if (!hasProc(config)) throw new Error('no /proc: the data service runs on Linux only');
  const used = log ?? dataLog(config.version);
  const file = parseDataFile(await readFile(config.dataFile, 'utf8'), config.dataFile);
  const ring = await loadKeys(file, config);
  const { keys } = kit.remoteKeys(config.issuer);
  return kit.listen(dataApp({ config, file, ring, log: used }, { keys }), config.port, '0.0.0.0');
};
