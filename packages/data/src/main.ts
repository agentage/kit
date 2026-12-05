#!/usr/bin/env node
import { dataLog, startData } from './app.js';

// The image entry (bin agentage-data): a bad setting, data.json or key exits 1 before it listens.
const log = dataLog(process.env['VERSION'] ?? '0.0.0');
try {
  const server = await startData(process.env, log);
  const stop = () => {
    server.close(() => void server.endStores().finally(() => process.exit(0)));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  log.info('data service started');
} catch (err) {
  log.error(err, 'data service refused to start');
  process.exit(1);
}
