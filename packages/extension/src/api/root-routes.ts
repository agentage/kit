import { type DownloadAnswer } from './download.js';

// First path segments the kit and the hosts own: a root route never takes one.
export const ROOT_ROUTE_OWN = [
  'api',
  'mcp',
  'app',
  'shell',
  'host',
  'health',
  'files',
  'connector',
  '.well-known',
] as const;

// A root route: an exact path the api container answers at that literal path, GET and HEAD only.
// A host whose primary extension forwards a file path at / sends it here with the path kept.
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

const problemOf = (routes: RootRouteEntry[], path: string, spec: RootRouteSpec): string | null => {
  if (!path.startsWith('/')) return 'path: starts with /';
  const first = path.split('/')[1] ?? '';
  if ((ROOT_ROUTE_OWN as readonly string[]).includes(first))
    return `path: /${first} is a reserved first segment`;
  if (path.includes('{')) return 'path: the exact path, no {param} segments';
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
