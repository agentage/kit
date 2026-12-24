import { type Fields, type Kind, type Level } from './event.schema.js';
import { cut, MAX_STRING, read, stringOf } from './redact.js';

export interface Row {
  kind: Kind;
  level: Level;
  msg: string;
  fields: Fields;
}

export interface HttpRow {
  method: string;
  route: string;
  status: number;
  ms: number;
  bytes?: number;
  reason?: string;
  errorType?: string;
  // The MCP clientInfo.name an initialize sent (Q14).
  clientInfo?: string;
  admin?: WideAdmin;
  // Set on a sampled row only: a reader divides its counts by it.
  sampleRate?: number;
}

// A call let in by the plain admin scope: the extension it was minted for and the token id.
export interface WideAdmin {
  azp?: string;
  jti?: string;
}

export interface McpRow {
  tool: string;
  ms: number;
  error?: unknown;
  admin?: WideAdmin;
}

export interface JobRow {
  name: string;
  runId: string;
  ms: number;
  error?: unknown;
}

const HEALTH = /^\/(health|healthz|livez|readyz)$/;

const typeOf = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

const failed = (err: unknown): Fields => (err === undefined ? {} : { 'error.type': typeOf(err) });

const wideFields = (admin?: WideAdmin): Fields =>
  admin
    ? {
        'agentage.admin': 'wide',
        ...(admin.azp ? { 'agentage.azp': admin.azp } : {}),
        ...(admin.jti ? { 'agentage.jti': admin.jti } : {}),
      }
    : {};

// An http row slower than this is a warn row, and it is never sampled away.
export const SLOW_MS = 1000;

const httpLevel = (status: number, ms: number): Level =>
  status >= 500 ? 'error' : status >= 400 || ms > SLOW_MS ? 'warn' : 'info';

// Health probes leave no row (logs-events Q2).
export const httpRow = (o: HttpRow): Row | null => {
  if (HEALTH.test(o.route)) return null;
  const route = cut(o.route, MAX_STRING);
  const fields: Fields = {
    'http.request.method': o.method,
    'http.route': route,
    'http.response.status_code': o.status,
    'agentage.duration_ms': o.ms,
    'agentage.bytes': o.bytes ?? 0,
    ...(o.reason ? { 'agentage.auth.reason': o.reason } : {}),
    ...(o.status >= 500 ? { 'error.type': o.errorType ?? String(o.status) } : {}),
    ...(o.clientInfo ? { 'agentage.client_info': o.clientInfo } : {}),
    ...(o.sampleRate ? { 'agentage.sample_rate': o.sampleRate } : {}),
    ...wideFields(o.admin),
  };
  const msg = `${o.method} ${route} ${o.status}`;
  return { kind: 'http', level: httpLevel(o.status, o.ms), msg, fields };
};

export const mcpRow = (o: McpRow): Row => ({
  kind: 'mcp',
  level: o.error !== undefined ? 'error' : o.ms > 5000 ? 'warn' : 'info',
  msg: `${o.tool} ${o.error !== undefined ? 'failed' : 'ok'} ${o.ms}ms`,
  fields: {
    'mcp.method.name': 'tools/call',
    'gen_ai.tool.name': o.tool,
    'agentage.duration_ms': o.ms,
    ...failed(o.error),
    ...wideFields(o.admin),
  },
});

export const jobRow = (o: JobRow): Row => ({
  kind: 'job',
  level: o.error === undefined ? 'info' : 'error',
  msg: `${o.name} ${o.error === undefined ? 'ok' : 'failed'} ${o.ms}ms`,
  fields: {
    'agentage.job.name': o.name,
    'agentage.job.run_id': o.runId,
    'agentage.duration_ms': o.ms,
    ...failed(o.error),
  },
});

export const spanRow = (name: string, ms: number, error?: unknown): Row => ({
  kind: 'span',
  level: error !== undefined ? 'error' : ms > 1000 ? 'warn' : 'info',
  msg: `${name} ${ms}ms`,
  fields: { 'agentage.span.name': name, 'agentage.duration_ms': ms, ...failed(error) },
});

export const eventRow = (name: string, fields: Fields, msg = name): Row => ({
  kind: 'event',
  level: 'info',
  msg,
  fields: { 'event.name': name, ...fields },
});

// where: the route, tool or job; an author's agentage.fingerprint passes through (Q11 A).
export const errorRow = (err: unknown, where?: string | Fields): Row => {
  const own = typeof where === 'string' ? { 'agentage.where': where } : (where ?? {});
  const error = err instanceof Error;
  const text = (key: string) => stringOf(read(err as object, key) ?? '');
  const [type, message] = error ? [text('name'), text('message')] : ['Error', stringOf(err)];
  const stack = error ? { 'exception.stacktrace': text('stack') } : {};
  const fields = { 'exception.type': type, 'exception.message': message, ...stack, ...own };
  return { kind: 'error', level: 'error', msg: `${type}: ${message}`, fields };
};
