import { readFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import express, { type Express } from 'express';
import helmet from 'helmet';
import * as kit from '@agentage/extension/internal';
import { configFromEnv, type DataConfig, type Env } from './config.js';
import { type DataFile, parseDataFile } from './data-file.js';
import { keyOf, type KeyRing, loadKeys, requireKey } from './keys.js';

export type DataParts = { config: DataConfig; file: DataFile; ring: KeyRing; log: kit.Log };

export const dataLog = (version: string): kit.Log =>
  kit.createLog({ extension: 'data', part: 'api', version });

// Server to server only: no CORS header, no cookie, no page. /health names it as a kit part.
export const dataApp = ({ config, file, ring, log }: DataParts): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet(), kit.agcidMiddleware);
  const { version, build } = config;
  app.get(
    '/health',
    kit.createHealthHandler({ extension: 'data', part: 'api', version, build, log })
  );
  app.use(kit.requestLine(log, () => undefined));
  app.get('/v1/caller', requireKey(ring, 'service'), (_req, res) => {
    const { service, ext } = keyOf(res);
    res.set('Cache-Control', 'no-store').json(kit.ok({ host: file.host, service, ext }));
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
  return kit.listen(dataApp({ config, file, ring, log: used }), config.port, '0.0.0.0');
};
