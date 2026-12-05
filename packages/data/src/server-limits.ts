import { type Server } from 'node:http';
import { type DataConfig } from './config.js';

// A caller that sends no header, or a slow body, loses its socket; an idle one is dropped after 30 s.
export const hardenServer = (server: Server, { limits }: Pick<DataConfig, 'limits'>): void => {
  server.maxConnections = limits.maxConnections;
  server.headersTimeout = 10_000;
  server.requestTimeout = Math.max(limits.bodyMs * 2, 60_000);
  server.keepAliveTimeout = 30_000;
};
