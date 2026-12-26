import { type Express } from 'express';
import { type AgentRow } from '../agents/agent-row.schema.js';
import { createAgentsRegistry } from '../api/agents-registry.js';
import { generatedOpenapi } from '../api/openapi-doc.js';
import { type PartContext } from '../context/context.js';
import { type RecordExtras } from '../discovery/discovery.js';
import { openapiPath } from '../discovery/openapi.js';
import { servedTools } from '../discovery/served-extras.js';
import { type HealthCheck } from '../health/health.js';
import { loadCreate, type ImportModule } from '../manifest/entry.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { hasStore, type HostPartKind } from '../manifest/parts.js';
import { type ImagePartKind } from '../manifest/primitives.schema.js';
import { messageOf } from '../log/log.js';
import { createSpan } from '../log/span.js';
import { mountWithConnector } from '../mcp/connector.js';
import { type McpAppOptions } from '../mcp/mcp-app.js';
import { createToolRegistry, type ToolEntry } from '../mcp/tools.js';
import { mountApiRoutes, type PartAppBase } from '../server/app.js';
import { mountApi } from '../server/api-routes.js';
import { runLog } from '../worker/run-log.js';
import { memoryRuns, storeRuns } from '../worker/runs.js';
import { createScheduler } from '../worker/scheduler.js';
import { type Env } from './build-info.js';
import { agentsIn, forwardIn } from './part-agents.js';

export interface RunnerInput {
  dir: string;
  pkg: ExtensionPackage;
  env: Env;
  ctx: () => PartContext;
  base: PartAppBase;
  openapi: Record<string, unknown> | null;
  importModule?: ImportModule;
  // Where the mcp endpoint is; /mcp when left out (a part image).
  mcpPaths?: string[];
  // A host with no token check: tools/list stays open whatever mcp.listing says.
  openListing?: boolean;
  // Set where the api part serves its agents: the mcp part adds its tools, and a run calls them.
  agentTools?: ToolEntry[];
  // The package has an mcp part, and another process runs it.
  toolsAway?: boolean;
  // The origin of the main service, for the tools of agents that a worker serves.
  mainUrl?: string | undefined;
  // This process runs the worker part too.
  workerHere?: boolean;
  // The origin of the own worker, for an api part that forwards the requests to its agents.
  workerUrl?: string | undefined;
}

// A part's routes for one app, and its jobs: start once every part is created, stop before the store closes.
export interface PartMount {
  mount: (app: Express) => void;
  checks?: Record<string, HealthCheck>;
  start?: () => void;
  // Ends the agent runs, before the drain; `stop` waits for them too.
  endRuns?: () => Promise<void>;
  stop?: () => void | Promise<void>;
  // What this part adds to the record the kit host serves (openapi, tools).
  record?: RecordExtras;
}

// ui has no code to run; every other part is its create(ctx).
export const callCreate = async <C>(
  input: RunnerInput,
  part: ImagePartKind,
  ctx: C
): Promise<unknown> => (await loadCreate<C>(input.dir, input.pkg, part, input.importModule))(ctx);

// A folder that cannot be read costs the list, never the start of the part.
const listedIn = (agents: { rows(): Promise<AgentRow[]> } | undefined, { log }: PartAppBase) =>
  agents?.rows().catch((err: unknown) => {
    log.warn('agent files not read', { reason: messageOf(err) });
    return [];
  });

const api = async (input: RunnerInput): Promise<PartMount> => {
  const ctx = input.ctx();
  const mounted = await mountApi(ctx, (api) => callCreate(input, 'api', api));
  const { router, routes, documents, files, rootRoutes } = mounted;
  // Declared routes guard at their own scope, whatever the committed file says.
  const openapi = routes.length > 0 ? generatedOpenapi(input.pkg, routes) : input.openapi;
  const options = {
    ...input.base,
    router,
    routes,
    openapi,
    wellKnown: documents,
    files,
    rootRoutes,
  };
  const { options: serve, forward } = mounted.agents;
  const agents = forward ? forwardIn(input) : agentsIn(input, 'api', serve);
  const record: RecordExtras = {
    ...(openapi && { openapi: openapiPath(input.pkg.agentage.id) }),
    agents: await listedIn(agents, input.base),
  };
  const mount = (app: Express) => {
    mountApiRoutes(app, options);
    if (agents?.routes) app.use(agents.routes);
  };
  return { mount, record, stop: agents?.stop, endRuns: agents?.stop };
};

const mcp = async (input: RunnerInput): Promise<PartMount> => {
  const registry = createToolRegistry();
  const ctx = input.ctx();
  const { tool, instructions, connector, connectorInfo, tools: registered, served } = registry;
  await callCreate(input, 'mcp', { ...ctx, tool, instructions, connector, connectorInfo });
  input.agentTools?.push(...registered);
  const token = !input.openListing && ctx.settings['mcp.listing'] === 'token';
  const listing: McpAppOptions['listing'] = token ? 'token' : 'open';
  const paths = input.mcpPaths;
  const options = { ...input.base, tools: registered, listing, paths, ...served };
  const mount = (app: Express) => mountWithConnector(app, options, registry.connectors);
  // Connector tools stay out of the record: the record lists the {id}_{name} tools only.
  const tools = servedTools(input.pkg.agentage.id, registry.tools);
  return { mount, record: tools.length ? { tools } : {} };
};

const worker = async (input: RunnerInput): Promise<PartMount> => {
  const ctx = input.ctx();
  const log = runLog(ctx.log);
  const runs = hasStore(input.pkg, 'postgres') ? storeRuns(ctx.store) : memoryRuns();
  const scheduler = createScheduler({ runs, log });
  const span = createSpan(log);
  const { agents: registrar, agentsServed } = createAgentsRegistry();
  const { serve } = registrar;
  const own = { log, span, schedule: scheduler.schedule, agents: { serve } };
  await callCreate(input, 'worker', { ...ctx, ...own });
  const agents = agentsIn(input, 'worker', agentsServed.options);
  // The same object ctx.health adds to, so a later registration still shows.
  const checks = Object.assign(input.base.checks ?? {}, scheduler.checks());
  const mount = (app: Express) => void (agents && app.use(agents.routes));
  const stop = async () => void (await Promise.all([scheduler.stop(), agents?.stop()]));
  return { mount, checks, start: scheduler.start, stop, endRuns: agents?.stop };
};

export const MOUNTS: Record<HostPartKind, (input: RunnerInput) => Promise<PartMount>> = {
  api,
  mcp,
  worker,
};
