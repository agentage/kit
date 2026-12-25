import cors, { type CorsOptions } from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet, { type HelmetOptions } from 'helmet';
import { type WellKnownEntry, type WellKnownRender } from '../api/well-known.js';
import { agcidMiddleware } from '../agcid/scope.js';
import { mountFiles } from '../api/files.js';
import { type FilesEntry } from '../api/files-registry.js';
import { CALLER_PATH } from '../auth/caller.schema.js';
import { methodsOf, routeAccess, routeWide, sameShape } from '../auth/route-access.js';
import { callerScopeMiddleware } from '../auth/caller-scope.js';
import { setCaller, setCleared, type TokenCheck } from '../auth/token-check.js';
import { type BuildInfo, type ServedRecord } from '../discovery/discovery.js';
import { type AppRowDoc } from '../discovery/served.schema.js';
import { apiPrefix } from '../discovery/openapi.js';
import { createHealthHandler, type HealthCheck } from '../health/health.js';
import { type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { type ImagePartKind } from '../manifest/primitives.schema.js';
import { analyticsHelmet } from './analytics.js';
import { callerHandler } from './caller-route.js';
import { discoveryHandler } from './discovery-handler.js';
import { errorHandler, notFound } from './errors.js';
import { requestLine } from './request-line.js';
import { type ApiHandler } from './part.types.js';
import { isDownload } from '../api/download.js';
import { type RootRouteEntry } from '../api/root-routes.js';
import { sendDownload } from './send-download.js';

export interface PartAppBase {
  pkg: ExtensionPackage;
  build: BuildInfo;
  log: Log;
  record?: ServedRecord | null;
  ownImage?: string;
  origin?: string;
  checks?: Record<string, HealthCheck>;
  // Set by the runtime for api and mcp parts (auth/part-auth.ts); unset in the test servers.
  tokenCheck?: TokenCheck;
  // The RFC 9728 document a token-protected part serves at /.well-known/oauth-protected-resource.
  resource?: Record<string, unknown>;
  // A ctx.exit() asked for in a request: SIGTERM by default (server/request-line.ts).
  onExit?: () => void;
  // Given by a host that also reads its health directly, so both answers name one instance.
  instance?: string;
  startedAt?: number;
  // Run before every route, /health included (the host's localOnly option).
  guards?: RequestHandler[];
  // The parts one host process runs, listed on /health; unset in a part image.
  parts?: ImagePartKind[];
  // The host's test clock, shown on /health when it is not 1.
  clockRate?: number;
  // The app nav row, when this container serves the app bundle at /app/{id}/.
  app?: AppRowDoc;
}

interface PartAppOptions extends PartAppBase {
  part: ImagePartKind;
  mount: (app: Express) => void;
  helmet?: HelmetOptions;
}

export interface ApiAppOptions extends PartAppBase {
  router: ApiHandler;
  openapi?: Record<string, unknown> | null;
  wellKnown?: WellKnownEntry[];
  // Registered ctx.route routes: a request none of them matches is 404 before any token check.
  routes?: { method: string; path: string; spec: { raw?: true } }[];
  // ctx.rootRoute routes: exact paths at / answered as their media type, GET and HEAD only.
  rootRoutes?: RootRouteEntry[];
  // ctx.files: git smart-HTTP at /files/{id}/*.
  files?: FilesEntry;
}

// api-standards section 6: CORS * without credentials on /.well-known/, /api/, /ui/ and /mcp.
export const PUBLIC_CORS: CorsOptions = {
  origin: '*',
  credentials: false,
  allowedHeaders: [
    'Authorization',
    'Content-Type',
    'agcid',
    'traceparent',
    'If-Match',
    'If-None-Match',
  ],
  exposedHeaders: ['agcid', 'ETag', 'Retry-After', 'RateLimit', 'WWW-Authenticate'],
};

// api-standards section 5: parts take bearer tokens only, so no handler or log ever sees a cookie.
const dropCookie: RequestHandler = (req, _res, next) => {
  delete req.headers.cookie;
  next();
};

export const BODY_LIMIT = '1mb';

const healthHandler = (options: PartAppOptions): RequestHandler =>
  createHealthHandler({
    extension: options.pkg.agentage.id,
    part: options.part,
    version: options.pkg.version,
    build: options.build,
    checks: options.checks,
    log: options.log,
    instance: options.instance,
    startedAt: options.startedAt,
    parts: options.parts,
    clockRate: options.clockRate,
  });

// RFC 9728 path form: the document of the resource at {path}, the one a 401 there names.
export const resourceDocAt = (app: Express, path: string, resource: Record<string, unknown>) => {
  const doc = { ...resource, resource: `${String(resource['resource'])}${path}` };
  app.get(`/.well-known/oauth-protected-resource${path}`, (_req, res) => void res.json(doc));
};

// The kit app every part image runs: agcid, headers, /health, discovery, the part, the envelope.
export const createPartApp = (options: PartAppOptions): Express => {
  const app = express();
  // An api part image and the host process of all parts are both the part api.
  const headers =
    options.helmet ?? (options.part === 'api' ? analyticsHelmet(options.pkg) : undefined);
  // The gateway calls parts over a private network; its X-Forwarded-Proto then sets req.protocol.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(dropCookie, agcidMiddleware, helmet(headers), ...(options.guards ?? []));
  app.get('/health', healthHandler(options));
  // After /health: it is probed every few seconds and never gets a request line.
  app.use(requestLine(options.log, options.onExit));
  if (options.part !== 'worker') {
    app.use('/.well-known', cors(PUBLIC_CORS));
    app.get('/.well-known/agentage-extension.json', discoveryHandler(options));
    const { resource } = options;
    if (resource)
      app.get('/.well-known/oauth-protected-resource', (_req, res) => void res.json(resource));
  }
  options.mount(app);
  app.use(notFound);
  app.use(errorHandler(options.log));
  return app;
};

// The committed OpenAPI document, bare JSON and anonymous like discovery (api-standards section 1).
const openapiHandler =
  (doc: Record<string, unknown>): RequestHandler =>
  (_req, res) =>
    void res.json(doc);

// Public like discovery, cached briefly: crawlers and registries read these from the root.
const wellKnownHandler =
  (render: WellKnownRender): RequestHandler =>
  async (_req, res) => {
    const doc = await render();
    res.setHeader('Cache-Control', 'public, max-age=300');
    if (typeof doc === 'string') res.type('text/plain').send(doc);
    else res.json(doc);
  };

// Before the body is read: each request checked for the access its OpenAPI operation declares.
const routeGuard = (options: ApiAppOptions): RequestHandler => {
  const prefix = apiPrefix(options.pkg.agentage.id);
  return async (req, res, next) => {
    const { routes } = options;
    const methods = methodsOf(req.method);
    const known = routes?.find((r) => methods.includes(r.method) && sameShape(r.path, req.path));
    // The mount as called (an alias too), so the row counts the callers of each prefix.
    if (known) res.locals['route'] = `${req.baseUrl.toLowerCase()}${known.path}`;
    if (routes?.length && !known) return next();
    if (!options.tokenCheck) {
      setCleared(req, 'open');
      return next();
    }
    const [doc, at] = [options.openapi, `${prefix}${req.path}`];
    const access = routeAccess(doc, req.method, at);
    const wide = routeWide(doc, req.method, at);
    const caller = await options.tokenCheck(req.get('authorization'), access, undefined, wide);
    if (caller) res.setHeader('Cache-Control', 'no-store');
    setCaller(req, caller);
    setCleared(req, access);
    next();
  };
};

// A root route answers its body as it is, with the media type it declares; the host of a
// primary extension (an app host change) forwards these with no credential, so like the
// well-known names they are anonymous.
const rootRouteHandler =
  (entry: RootRouteEntry): RequestHandler =>
  async (_req, res) => {
    const answer = await entry.render();
    if (!isDownload(answer))
      throw new Error(`root route ${entry.path}: download() answers the route`);
    return sendDownload(res, answer, entry.spec.produces);
  };

// JSON for every route; the exact bytes for a raw route (the signature covers them).
const bodyParser = (options: ApiAppOptions): RequestHandler => {
  const json = express.json({ limit: BODY_LIMIT });
  const raw = express.raw({ type: () => true, limit: BODY_LIMIT, inflate: false });
  return (req, res, next) => {
    const methods = methodsOf(req.method);
    const hit = options.routes?.find(
      (r) => methods.includes(r.method) && sameShape(r.path, req.path)
    );
    return (hit?.spec.raw ? raw : json)(req, res, next);
  };
};

// The api routes on an app: the part's own (createApiApp) or the host's one app of all parts.
export const mountApiRoutes = (app: Express, options: ApiAppOptions): void => {
  const { id } = options.pkg.agentage;
  if (options.files) mountFiles(app, id, options.files, options.tokenCheck);
  const prefix = apiPrefix(id);
  app.use(prefix, cors(PUBLIC_CORS));
  for (const { name, render } of options.wellKnown ?? [])
    app.get(`/.well-known/${name}`, wellKnownHandler(render));
  for (const entry of options.rootRoutes ?? []) app.get(entry.path, rootRouteHandler(entry));
  const { openapi } = options;
  if (openapi) app.get(`${prefix}/openapi.json`, openapiHandler(openapi));
  // Only where tokens are checked: a host with no check has no caller to name.
  if (options.tokenCheck) app.get(`${prefix}${CALLER_PATH}`, callerHandler(id, options.tokenCheck));
  app.use(prefix, routeGuard(options), bodyParser(options), callerScopeMiddleware, options.router);
};

export const createApiApp = (options: ApiAppOptions): Express =>
  createPartApp({ ...options, part: 'api', mount: (app) => mountApiRoutes(app, options) });
