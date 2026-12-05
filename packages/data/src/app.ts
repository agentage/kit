import { readFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import express, { type Express } from 'express';
import helmet from 'helmet';
import * as kit from '@agentage/extension/internal';
import { configFromEnv, type DataConfig, type Env } from './config.js';
import { type DataFile, parseDataFile } from './data-file.js';
import { keyOf, type KeyRing, loadKeys, requireKey } from './keys.js';
import { inFlight } from './limits.js';
import { requireUser, userOf, type UserTokenDeps } from './user-token.js';

export type DataParts = { config: DataConfig; file: DataFile; ring: KeyRing; log: kit.Log };
type Tokens = Pick<UserTokenDeps, 'keys'>;

export const dataLog = (version: string): kit.Log =>
  kit.createLog({ extension: 'data', part: 'api', version });

// Server to server only: no CORS header, no cookie, no page. /health names it as a kit part.
export const dataApp = ({ config, ring, log }: DataParts, { keys }: Tokens): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet(), kit.agcidMiddleware);
  const { version, build } = config;
  app.get(
    '/health',
    kit.createHealthHandler({ extension: 'data', part: 'api', version, build, log })
  );
  app.use(kit.requestLine(log, () => undefined));
  const user = requireUser({ issuer: config.issuer, audience: config.audience, keys }, 'read');
  // A diagnostic: removed when the data routes arrive.
  app.get('/v1/caller', requireKey(ring, 'service'), inFlight(), user, (_req, res) => {
    const [{ service, ext }, { sub, verb }] = [keyOf(res), userOf(res)];
    res.set('Cache-Control', 'no-store').json(kit.ok({ service, ext, sub, verb }));
  });
  app.use(kit.notFound, kit.errorHandler(log));
  return app;
};

// Settings, data.json and every key are read before the port opens: a bad one never listens.
export const startData = async (env: Env, log?: kit.Log): Promise<Server> => {
  const config = configFromEnv(env);
  const used = log ?? dataLog(config.version);
  const file = parseDataFile(await readFile(config.dataFile, 'utf8'), config.dataFile);
  const ring = await loadKeys(file, config);
  const { keys } = kit.remoteKeys(config.issuer);
  return kit.listen(dataApp({ config, file, ring, log: used }, { keys }), config.port, '0.0.0.0');
};
