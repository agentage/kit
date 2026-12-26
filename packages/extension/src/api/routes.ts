import { type z } from 'zod';
import { CALLER_PATH } from '../auth/caller.schema.js';
import { badAdmin, badScope, type Access, type Caller } from '../auth/token-check.js';
import { type PartContext } from '../context/context.js';
import { type Reply } from '../envelope/envelope.js';
import { type DownloadAnswer } from './download.js';
import { createAgentsRegistry, type ApiAgentsRegistrar } from './agents-registry.js';
import { createFilesRegistry, type FilesRegistrar } from './files-registry.js';
import { createRootRouteRegistry, type RootRouteRegistrar } from './root-routes.js';
import { createWellKnownRegistry, type WellKnownRegistrar } from './well-known.js';

export const ROUTE_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

export type RouteMethod = (typeof ROUTE_METHODS)[number];

type ObjectSchema = z.ZodObject;

export interface RouteSpec<
  I extends ObjectSchema,
  O extends z.ZodType,
  S extends Access = Access,
  Q extends ObjectSchema = never,
  Y extends ObjectSchema = never,
> {
  summary: string;
  // What the route needs: {id}:{scope}, or public; read when left out.
  scope?: S;
  // On an admin route: only {id}:admin passes, never the plain admin scope (x-agentage-admin: own).
  admin?: 'own';
  // get and delete read it from the query, post, put and patch from the JSON body.
  input?: I;
  output?: O;
  // The {name} segments parsed like input; strings when left out.
  params?: Q;
  // The query string parsed on any method (a one-click link that posts); get and delete read input from it.
  query?: Y;
  // The route sends an ETag and reads If-Match: the contract adds both headers and 412.
  etag?: true;
  // The success status the contract documents; 200 when left out.
  status?: 200 | 201 | 204;
  // The body as it is, no envelope (a shape a client already reads); with etag a GET answers 304.
  bare?: true;
  // The media type of a non-JSON answer (application/zip): the handler returns download(...).
  produces?: string;
  // The body is not parsed: the handler reads the exact bytes in rawBody (a signed webhook); 1 MB at most.
  raw?: true;
}

// The {name} segments of a path, each a string.
export type ParamsOf<P extends string> = P extends `${string}{${infer N}}${infer R}`
  ? { [K in N]: string } & ParamsOf<R>
  : Record<never, string>;

// The token check ran before a scoped route, so only a public or optional one can be anonymous.
export interface RouteRequest<
  I,
  P extends string,
  S extends Access = Access,
  Q = never,
  Y = never,
> {
  input: I;
  query: [Y] extends [never] ? Record<never, never> : Y;
  // The client address behind the gateway (X-Forwarded-For from a private network).
  ip: string;
  params: [Q] extends [never] ? ParamsOf<P> : Q;
  caller: S extends 'public' | 'optional' ? Caller | null : Caller;
  ifMatch?: string;
  // The exact body bytes of a raw route; empty on any other route.
  rawBody: Buffer;
  // A request header, case-insensitive.
  header: (name: string) => string | undefined;
}

type Answer<T> = T | Reply<T> | DownloadAnswer;

export type RouteHandler<
  I extends ObjectSchema,
  O extends z.ZodType,
  P extends string,
  S extends Access = Access,
  Q extends ObjectSchema = never,
  Y extends ObjectSchema = never,
> = (
  request: RouteRequest<
    z.output<I>,
    P,
    S,
    [Q] extends [never] ? never : z.output<Q>,
    [Y] extends [never] ? never : z.output<Y>
  >
) => Answer<z.input<O>> | Promise<Answer<z.input<O>>>;

// Registers a route under /api/{id}; the kit validates, wraps the envelope and writes openapi.json.
export type RouteRegistrar = <
  P extends string,
  I extends ObjectSchema = z.ZodObject<Record<never, z.ZodType>>,
  O extends z.ZodType = z.ZodUnknown,
  S extends Access = 'read',
  Q extends ObjectSchema = never,
  Y extends ObjectSchema = never,
>(
  method: RouteMethod,
  path: P,
  spec: RouteSpec<I, O, S, Q, Y>,
  handler: RouteHandler<I, O, P, S, Q, Y>
) => void;

export interface ApiContext extends PartContext {
  readonly route: RouteRegistrar;
  readonly wellKnown: WellKnownRegistrar;
  readonly rootRoute: RootRouteRegistrar;
  readonly files: FilesRegistrar;
  readonly agents: ApiAgentsRegistrar;
}

type Params = Record<string, unknown>;

export interface RouteEntry {
  method: RouteMethod;
  path: string;
  spec: RouteSpec<ObjectSchema, z.ZodType, Access, ObjectSchema, ObjectSchema>;
  handler: (
    request: RouteRequest<Record<string, unknown>, string, 'public', Params, Params>
  ) => unknown;
}

const PATH = /^(\/([A-Za-z0-9._~-]+|\{[A-Za-z_][A-Za-z0-9_]*\}))+$/;

const MEDIA_TYPE = /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/i;

const producesProblem = ({ produces = '', output, status, etag }: RouteEntry['spec']) => {
  if (!MEDIA_TYPE.test(produces)) return `produces ${produces}: a media type, as application/zip`;
  if (output || etag || (status ?? 200) !== 200)
    return 'produces a file: no output, etag or status';
  return null;
};

const problemOf = (routes: RouteEntry[], { method, path, spec }: RouteEntry) => {
  if (!ROUTE_METHODS.includes(method))
    return `method ${String(method)}: one of get, post, put, patch, delete`;
  if (!PATH.test(path)) return 'path: /segments and {param} segments under /api/{id}';
  if (path.toLowerCase() === CALLER_PATH)
    return 'is the kit route of the caller: pick another path';
  if (routes.some((r) => r.method === method && r.path === path)) return 'is registered twice';
  if (!spec.summary) return 'needs a summary: it documents the route';
  if (spec.raw && (spec.input || ['get', 'delete'].includes(method)))
    return 'raw reads its body in the handler: post, put or patch, and no input';
  if (spec.bare && spec.produces) return 'bare answers JSON, produces a download: pick one';
  return (
    (spec.produces !== undefined && producesProblem(spec)) || badScope(spec.scope) || badAdmin(spec)
  );
};

export const createRouteRegistry = () => {
  const routes: RouteEntry[] = [];
  const route: RouteRegistrar = (method, path, spec, handler) => {
    const entry = { method, path, spec, handler: handler as RouteEntry['handler'] };
    const problem = problemOf(routes, entry);
    if (problem) throw new Error(`route ${String(method).toUpperCase()} ${path} ${problem}`);
    routes.push(entry);
  };
  const { files, served } = createFilesRegistry();
  return {
    route,
    routes,
    files,
    filesServed: served,
    ...createAgentsRegistry(),
    ...createWellKnownRegistry(),
    ...createRootRouteRegistry(),
  };
};
