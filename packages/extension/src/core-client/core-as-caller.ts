import { coreUrlOf } from './core-client.js';
import { type Fetch } from './http.js';

export interface CoreAsCallerOptions {
  // An origin; left out: the AGENTAGE_CORE_URL of env. Never a value of the request.
  url?: string;
  env?: Readonly<Record<string, string | undefined>>;
  fetch?: Fetch;
  timeoutMs?: number;
}

// The request of a route handler: only its authorization header is read.
export interface CallerHeaders {
  header: (name: string) => string | undefined;
}

export interface CoreCallInit {
  method?: string;
  body?: string;
}

export type CoreAsCaller = (path: string, init?: CoreCallInit) => Promise<Response>;

const API_PATH = /^\/api\/[a-z][a-z0-9-]*(\/|$)/;

// Tested after the URL parser resolved dot segments (also %2e), so the path cannot leave /api/<id>.
const urlOf = (origin: string, path: string): string => {
  const url = path.startsWith('/') && !path.startsWith('//') ? new URL(path, origin) : undefined;
  if (url?.origin !== origin || !API_PATH.test(url.pathname) || url.hash)
    throw new Error(`${path}: not an api path`);
  return url.href;
};

const originOf = (o: CoreAsCallerOptions): string => {
  const raw = o.url ?? coreUrlOf(o.env ?? {});
  if (!raw || !URL.canParse(raw)) throw new Error('no core address (AGENTAGE_CORE_URL)');
  return new URL(raw).origin;
};

const headersOf = (req: CallerHeaders, init: CoreCallInit) => {
  const authorization = req.header('authorization');
  return {
    accept: 'application/json',
    ...(init.body !== undefined && { 'content-type': 'application/json' }),
    ...(authorization && { authorization }),
  };
};

// A call of an api path on the core host with the caller's own token; nothing else of the request goes.
export const coreAsCaller =
  (req: CallerHeaders, o: CoreAsCallerOptions = {}): CoreAsCaller =>
  async (path, init = {}) => {
    const url = urlOf(originOf(o), path);
    return (o.fetch ?? fetch)(url, {
      method: init.method ?? 'GET',
      headers: headersOf(req, init),
      ...(init.body !== undefined && { body: init.body }),
      redirect: 'error',
      signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
    });
  };
