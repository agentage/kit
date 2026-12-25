import { join } from 'node:path';
import { generatedOpenapi, schemaOf } from '../../api/openapi-doc.js';
import { type ApiContext, type RouteEntry } from '../../api/routes.js';
import { apiPrefix, OPENAPI_FILE, readOpenapi } from '../../discovery/openapi.js';
import { loadCreate } from '../../manifest/entry.js';
import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { normalizeParts } from '../../manifest/parts.js';
import { readJsonIfExists } from '../../manifest/read-manifest.js';
import { canonical, type McpSnapshot } from '../../mcp/snapshot.js';
import { prefixed, type McpContext, type ToolEntry } from '../../mcp/tools.js';
import { type CheckInput, type CheckRule, type Finding } from '../check.js';
import { registeredRoutes, registeredTools } from '../record-extras.js';
import { agentFindings } from './agents.js';

type Json = Record<string, unknown>;
type Route = { path: unknown; stack: { method?: string }[] };
type Layer = { name: string; route?: Route; handle?: { stack?: unknown } };
type Router = { stack?: Layer[]; router?: Router };

// Same fix for every contract finding, so a weak model runs it verbatim.
export const FIX = 'run: npm run build && npx agentage extension check --write';

const differing = (generated: Json, committed: Json): string[] =>
  [...new Set([...Object.keys(generated), ...Object.keys(committed)])].filter(
    (key) => JSON.stringify(canonical(generated[key])) !== JSON.stringify(canonical(committed[key]))
  );

const routeKeys = (prefix: string, { path, stack }: Route): string[] =>
  [path].flat().flatMap((one) => {
    const at = `${prefix}${String(one).replace(/:(\w+)/g, '{$1}')}`;
    // router.all names no method, so it has no operation to compare.
    return stack.flatMap(({ method }) => (method ? [`${method.toUpperCase()} ${at}`] : []));
  });

// Express routes (of a Router or an express() app) as OpenAPI keys; a sub-router hides its routes, so it never matches one.
const servedRoutes = (prefix: string, app: unknown): string[] => {
  const { stack, router } = (app ?? {}) as Router;
  return (stack ?? router?.stack ?? []).flatMap(({ name, route, handle }) => {
    if (route) return routeKeys(prefix, route);
    return handle?.stack ? [`${name} sub-router`] : [];
  });
};

const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

const operations = (doc: Json): [string, Json][] =>
  Object.entries((doc['paths'] ?? {}) as Record<string, Json>).flatMap(([path, ops]) =>
    Object.entries(ops ?? {})
      .filter(([method]) => METHODS.has(method))
      .map(([method, op]): [string, Json] => [`${method.toUpperCase()} ${path}`, op as Json])
  );

// One entry per operation and per top-level key, so a diff names what moved.
const flat = (doc: Json): Json => {
  const top = Object.entries(doc).filter(([key]) => key !== 'paths');
  return Object.fromEntries([...top, ...operations(doc)]);
};

const declaresAccess = (security: unknown): boolean =>
  Array.isArray(security) &&
  (security.length === 0 ||
    security.some((need: Json) => Object.values(need ?? {}).some((s) => (s as []).length > 0)));

const apiProblems = (doc: Json, routes: string[], version: string): string[] => {
  const ops = operations(doc);
  const served = new Set([`info.version ${version}`, ...routes]);
  const info = (doc['info'] as Json | undefined)?.['version'];
  const documented = new Set([`info.version ${String(info)}`, ...ops.map(([key]) => key)]);
  const diff = [...served, ...documented].filter((k) => !served.has(k) || !documented.has(k));
  const open = ops.filter(([, op]) => !declaresAccess(op['security'] ?? doc['security']));
  return [
    ...(diff.length > 0
      ? [`differs from the generated contract (${diff.join(', ')}); ${FIX}`]
      : []),
    ...open.map(([key]) => `${key} declares neither a scope nor security: []`),
  ];
};

type Doc = Json | null;

const routeProblems = (
  pkg: ExtensionPackage,
  doc: Doc,
  routes: RouteEntry[],
  returned: unknown
) => {
  if (returned) return ['the api part registers ctx.route routes and returns a router: pick one'];
  if (!doc) return [`is missing: check --write generates it from the ctx.route routes; ${FIX}`];
  const diff = differing(flat(generatedOpenapi(pkg, routes)), flat(doc));
  return diff.length > 0
    ? [`differs from the generated contract (${diff.join(', ')}); ${FIX}`]
    : [];
};

const routerProblems = (pkg: ExtensionPackage, doc: Doc, returned: unknown) =>
  doc
    ? apiProblems(doc, servedRoutes(apiPrefix(pkg.agentage.id), returned), pkg.version)
    : [`is missing: the api part commits its contract; ${FIX}`];

const apiSurface = async ({ dir, pkg }: CheckInput): Promise<Finding[]> => {
  const create = await loadCreate<ApiContext>(dir, pkg, 'api').catch(() => null);
  if (!create) return [];
  const { routes, returned } = await registeredRoutes(create, pkg);
  const doc = await readOpenapi(dir);
  const found =
    routes.length > 0
      ? routeProblems(pkg, doc, routes, returned)
      : routerProblems(pkg, doc, returned);
  return found.map((problem) => ({ file: OPENAPI_FILE, problem }));
};

// As the server lists it: title, annotations and outputSchema only when set.
const listed = (id: string, { name, spec }: ToolEntry): Json => ({
  name: prefixed(id, name),
  ...(spec.title !== undefined && { title: spec.title }),
  description: spec.description,
  inputSchema: schemaOf(spec.input, 'input'),
  ...(spec.output && { outputSchema: schemaOf(spec.output, 'output') }),
  ...(spec.annotations && { annotations: spec.annotations }),
});

const byName = ({ serverInfo, tools }: McpSnapshot): Json => ({
  serverInfo,
  ...Object.fromEntries(tools.map((tool) => [String(tool['name']), tool])),
});

// The tool list the mcp part serves, generated from its code: what {id}.mcpc.json must hold.
export const generatedMcp = async (
  create: (ctx: McpContext) => unknown,
  pkg: ExtensionPackage
): Promise<McpSnapshot> => {
  const { id } = pkg.agentage;
  const tools = (await registeredTools(create, pkg)).map((tool) => listed(id, tool));
  return { serverInfo: { name: `agentage-${id}`, version: pkg.version }, tools };
};

const mcpSurface = async ({ dir, pkg }: CheckInput): Promise<Finding[]> => {
  const create = await loadCreate<McpContext>(dir, pkg, 'mcp').catch(() => null);
  if (!create) return [];
  const file = `${pkg.agentage.id}.mcpc.json`;
  const committed = (await readJsonIfExists(join(dir, file))) as McpSnapshot | undefined;
  if (!committed)
    return [{ file, problem: `is missing: the mcp part commits its tool list; ${FIX}` }];
  const diff = differing(byName(await generatedMcp(create, pkg)), byName(committed));
  const problem = `differs from the generated tool list (${diff.join(', ')}); ${FIX}`;
  return diff.length > 0 ? [{ file, problem }] : [];
};

// The committed contracts equal what the code serves, and agent files fit them; entries names a part that does not load.
export const surface: CheckRule = {
  name: 'surface',
  run: async (input) => {
    const { code } = normalizeParts(input.pkg.agentage.parts);
    const api = code.api ? await apiSurface(input) : [];
    const mcp = code.mcp ? await mcpSurface(input) : [];
    return [...api, ...mcp, ...(await agentFindings(input))];
  },
};
