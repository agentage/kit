import { SLOW_MS } from '@agentage/logs';
import { type Request, type RequestHandler, type Response } from 'express';
import { requestScope, sigtermOnce } from '../agcid/current.js';
import { callerOf, wideFieldsOf } from '../auth/token-check.js';
import { type Log } from '../log/log.js';

const MOUNT = /^\/(?:api\/[^/]+|mcp|\.well-known|ui)(?=\/|$)/;
const ASSET = /\.(m?js|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf)$/i;

// The matched route template, never the raw URL, so no id or query string reaches the log.
export const routeOf = (req: Request, res?: Response): string => {
  const known: unknown = res?.locals?.['route'];
  if (typeof known === 'string') return known;
  const url = req.originalUrl?.split('?')[0] ?? '';
  const prefix = MOUNT.exec(url)?.[0] ?? '';
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== 'string') return '(unmatched)';
  return path.startsWith(prefix) ? path : `${prefix}${path}`;
};

// A tools/call is its mcp row (Q1); a page asset served fine leaves none (Q2).
const skipped = (req: Request, res: Response): boolean =>
  res.locals['toolCall'] === true || (res.statusCode < 400 && ASSET.test(req.path));

// Documents that hosts and tools poll: the app host reads discovery every 5 s from each copy.
const MACHINE = /^\/(?:\.well-known\/|api\/[^/]+\/openapi\.json$)/;
// The share of good, fast reads of a machine route that is logged.
export const SAMPLE_RATE = 0.001;

// The rate of a row that is sampled; undefined: always logged.
const rateOf = (route: string, status: number, ms: number): number | undefined =>
  MACHINE.test(route) && status < 400 && ms <= SLOW_MS ? SAMPLE_RATE : undefined;

const localOf = (res: Response, key: string): string | undefined => {
  const value: unknown = res.locals[key];
  return typeof value === 'string' ? value : undefined;
};

// One http row per request on finish, a sample on a machine route; then a ctx.exit() asked for in it.
export const requestLine =
  (
    log: Log,
    onExit: () => void = sigtermOnce,
    random: () => number = Math.random
  ): RequestHandler =>
  (req, res, next) => {
    const start = performance.now();
    const scope = requestScope.getStore();
    res.on('finish', () => {
      const [route, ms] = [routeOf(req, res), Math.round(performance.now() - start)];
      const sampleRate = rateOf(route, res.statusCode, ms);
      if (!skipped(req, res) && (sampleRate === undefined || random() < sampleRate))
        log.http({
          method: req.method,
          route,
          status: res.statusCode,
          ms,
          sampleRate,
          bytes: Number(res.getHeader('content-length') ?? 0),
          reason: localOf(res, 'authReason'),
          errorType: localOf(res, 'errorType'),
          clientInfo: localOf(res, 'clientInfo'),
          ...wideFieldsOf(callerOf(req)),
        });
      if (scope?.exit) onExit();
    });
    next();
  };
