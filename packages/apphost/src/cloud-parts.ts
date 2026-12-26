import { type IncomingHttpHeaders } from 'node:http';
import { type RequestHandler } from 'express';
import { fail } from '@agentage/extension/internal';
import { type Toll } from './auth-exchange.js';
import { type CloudDiscovery, type Combined } from './cloud-discovery.js';
import { forwardTo } from './cloud-proxy.js';
import { type CloudSession } from './cloud-session.js';
import { bareHeaders } from './cloud-swap.js';
import { type CodedCache } from './static-compress.js';
import {
  isFileOf,
  type Route,
  type RoutedPart,
  partRoute,
  primaryOf,
  routeOf,
} from './route-of.js';

// 503 with Retry-After for a public part whose entry is starting, down or failed.
export const unavailableIf = ({ document }: Combined, id: string, part: RoutedPart): void => {
  const entry = document.extensions.find((e) => e.id === id);
  if (entry?.expose[part] !== 'public' || ['running', 'disabled'].includes(entry.state)) return;
  throw fail('UNAVAILABLE', `${id} is ${entry.state}`, { retryAfter: 5 });
};

// The credential of an api part: its own token, or none for an anonymous request (the part decides).
export const apiHeaders = (
  session: CloudSession,
  req: Parameters<RequestHandler>[0],
  id: string,
  toll?: Toll
): Promise<IncomingHttpHeaders> =>
  session.swap
    ? session.swap(req, { id, part: 'api', ...(toll && { toll }) })
    : session.headersFor(req, id, toll);

// No credential to the app part; a token only for an /api path (a D82 well-known name gets none).
const headersOf = async (
  session: CloudSession,
  req: Parameters<RequestHandler>[0],
  route: Route
): Promise<IncomingHttpHeaders> => {
  if (route.part === 'app') {
    const rest = { ...req.headers };
    delete rest.cookie;
    delete rest.authorization;
    return rest;
  }
  if (route.part === 'api' && req.path.startsWith('/api/'))
    return apiHeaders(session, req, route.id);
  if (!session.swap) return req.headers;
  // Exchange-all: /mcp gets only its own token; a well-known name and a site page get none.
  if (route.part === 'mcp') return session.swap(req, { id: route.id, part: 'mcp' });
  return bareHeaders(req.headers);
};

// The request line names the matched row's id (from the installation), never the path sent.
const templateOf = ({ part, id }: Route, under: string) =>
  under.startsWith(`/${part}/`) ? `/${part}/${id}/*` : `${under.replace(/\/$/, '')}/*`;

// An installed id with no public route now: its row names it before the 503 (a caller id never).
const notRouted = (
  res: Parameters<RequestHandler>[1],
  combined: Combined,
  id: string,
  part: RoutedPart
) => {
  if (combined.document.extensions.some((e) => e.id === id))
    res.locals['route'] = `/${part}/${id}/*`;
  unavailableIf(combined, id, part);
};

// A file of the primary: a path of no other row whose last segment has a dot goes to the api
// part of the primary with the path kept, anonymous like a page. No public api part is the 404
// of a miss; a public api part of a starting or down row is the 503 of that part. True: handled.
const primaryFile = async (
  res: Parameters<RequestHandler>[1],
  combined: Combined,
  session: CloudSession,
  req: Parameters<RequestHandler>[0],
  next: Parameters<RequestHandler>[2]
): Promise<boolean> => {
  const id = primaryOf(combined.document, req.path);
  if (id === undefined || !isFileOf(req.path)) return false;
  const route = partRoute(combined.routes, id, 'api', 'public');
  res.locals['route'] = `/api/${id}/*`;
  if (!route) {
    unavailableIf(combined, id, 'api');
    throw fail('NOT_FOUND', 'Not found');
  }
  const headers = await headersOf(session, req, route);
  forwardTo(req, res, next, {
    id: route.id,
    prefix: '/',
    upstream: route.upstream,
    headers,
  });
  return true;
};

// Only a public route of a running entry is served, then a file of the primary, then the site of
// a pages host; else 404.
export const partRoutes =
  (discovery: CloudDiscovery, session: CloudSession, coded?: CodedCache): RequestHandler =>
  async (req, res, next) => {
    const combined = discovery.current();
    const hit = routeOf(combined.routes, req.path);
    if (hit && !('route' in hit)) notRouted(res, combined, hit.id, hit.part);
    if (!hit || !('route' in hit)) {
      if (await primaryFile(res, combined, session, req, next)) return;
      return next();
    }
    const { route, under } = hit;
    res.locals['route'] = templateOf(route, under);
    if (route.part === 'app' && req.method !== 'GET') return next();
    const headers = await headersOf(session, req, route);
    const app = route.part === 'app' && coded && { coded };
    forwardTo(req, res, next, {
      id: route.id,
      prefix: under,
      upstream: route.upstream,
      headers,
      ...app,
    });
  };
