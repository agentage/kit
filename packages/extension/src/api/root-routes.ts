import { type DownloadAnswer } from './download.js';

// First path segments the kit and the hosts own: a root route never takes one.
export const ROOT_ROUTE_OWN = [
  'api',
  'mcp',
  'app',
  'ui',
  'shell',
  'host',
  'health',
  'files',
  'connector',
  'git',
  '.well-known',
] as const;

// A root route: an exact path the api container answers at that literal path, GET and HEAD only.
// The host of a primary extension (an app host change) forwards the file paths at / here with
// the path kept; no host does it yet.
export interface RootRouteSpec {
  summary: string;
  // The media type of the body (text/plain); download() answers the route, the envelope never.
  produces: string;
}

// The body as it is: download(...) with bytes or a stream (api/download.ts).
export type RootRouteRender = () => DownloadAnswer | Promise<DownloadAnswer>;

export type RootRouteRegistrar = (
  path: string,
  spec: RootRouteSpec,
  render: RootRouteRender
) => void;

export interface RootRouteEntry {
  path: string;
  spec: RootRouteSpec;
  render: RootRouteRender;
}

const MEDIA_TYPE = /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/i;

// The path is handed to Express as a route pattern: only exact literal segments are safe, and
// Express matches without case, so uppercase (a reserved segment in disguise) is refused too.
const EXACT_PATH = /^(?:\/[a-z0-9._~-]+)+$/;

const problemOf = (routes: RootRouteEntry[], path: string, spec: RootRouteSpec): string | null => {
  if (!path.startsWith('/')) return 'path: starts with /';
  if (!EXACT_PATH.test(path))
    return 'path: exact and literal, of lowercase letters, digits, ., -, _ and ~ only';
  const first = path.split('/')[1] ?? '';
  if ((ROOT_ROUTE_OWN as readonly string[]).includes(first))
    return `path: /${first} is a reserved first segment`;
  if (routes.some((r) => r.path === path)) return 'is registered twice';
  if (!spec.summary) return 'needs a summary: it documents the route';
  if (!MEDIA_TYPE.test(spec.produces))
    return `produces ${spec.produces}: a media type, as text/plain`;
  return null;
};

export const createRootRouteRegistry = () => {
  const routes: RootRouteEntry[] = [];
  const rootRoute: RootRouteRegistrar = (path, spec, render) => {
    const problem = problemOf(routes, path, spec);
    if (problem) throw new Error(`root route ${path} ${problem}`);
    routes.push({ path, spec, render });
  };
  return { rootRoute, rootRoutes: routes };
};
