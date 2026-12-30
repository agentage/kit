import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Request, type RequestHandler } from 'express';
import { decodeJwt } from 'jose';
import { type AgentCaller, type ServeAgents } from '../api/agents-registry.js';
import { runAsCaller } from '../auth/caller-scope.js';
import {
  callerOf,
  setCaller,
  tokenIdOf,
  tokenSourcesOf,
  withJti,
  withSources,
  type TokenCheck,
} from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { type AgentFile } from './agent-file.js';
import { refuse } from './agent-refusal.js';
import { createAgentRoutes } from './agent-routes.js';
import { type StartAsk } from './agent-routes.types.js';
import { type AgentRef } from './agent-run.schema.js';
import { type RunReads } from './agent-run-rows.js';
import { createAgentRuns } from './agent-runs.js';
import { agentRowOf, agentsOf, agentToolNames, findAgent } from './package-agents.js';
import { type AgentDefinition, type ToolBinding } from './runner.types.js';

// The tools of one run by name, called with the token of its caller until the signal ends the run.
export type AgentTools = (
  names: string[],
  authorization: string,
  signal: AbortSignal
) => ToolBinding | Promise<ToolBinding>;

interface AgentServiceInput {
  dir: string;
  pkg: ExtensionPackage;
  log: Log;
  tokenCheck: TokenCheck;
  toolsOf: AgentTools;
  serve: ServeAgents;
}

// The run goes on after its request, so it takes the caller and the header with it.
interface Asker {
  caller: AgentCaller;
  authorization: string;
}

const MAX_SECONDS = 240;
const TOKEN_MARGIN = 20;
const MIN_SECONDS = 10;

const runAs = <T>({ caller, authorization }: Asker, fn: () => T): T =>
  runAsCaller(caller, fn, authorization);

// Only of a bearer that the guard verified.
const secondsLeftOf = (authorization: string): number | undefined => {
  const { exp } = decodeJwt(authorization.split(' ')[1] ?? '');
  return exp === undefined ? undefined : Math.floor(exp - Date.now() / 1000);
};

const askerOf = (req: Request): Asker => {
  const own = callerOf(req);
  if (!own) throw fail('UNAUTHORIZED', 'Missing token');
  const authorization = req.get('authorization') ?? '';
  const caller = { ...own, secondsLeft: secondsLeftOf(authorization) };
  // A copy has none of its own: a lost list would read as "all sources".
  withSources(withJti(caller, tokenIdOf(own)), tokenSourcesOf(own));
  return { caller, authorization };
};

export const guardOf =
  ({ pkg, tokenCheck }: Pick<AgentServiceInput, 'pkg' | 'tokenCheck'>): RequestHandler =>
  async (req, res, next) => {
    const { id } = pkg.agentage;
    if (req.params['id'] !== id) throw refuse('AGENT_NOT_FOUND', 'no such extension here');
    res.locals['route'] = `/agent/${id}/*`;
    const access = ['GET', 'HEAD'].includes(req.method) ? 'read' : 'write';
    setCaller(req, await tokenCheck(req.get('authorization'), access));
    res.setHeader('Cache-Control', 'no-store');
    next();
  };

const agentIn =
  ({ dir, pkg }: AgentServiceInput) =>
  async ({ id, name }: AgentRef): Promise<AgentDefinition> => {
    const found = await findAgent(dir, pkg, name);
    if (!found) throw refuse('AGENT_NOT_FOUND', `${id} has no agent ${name}`);
    if (!found.agent) throw refuse('AGENT_REFUSED', `${found.file}: ${found.error}`);
    return { ...found.agent, extension: { id, version: pkg.version } };
  };

// A cancel by a shutdown writes the end of a run with no request, so the store gets its caller here.
const readsOf = ({ serve }: AgentServiceInput, asker: Asker): RunReads => {
  const { store, notes } = runAs(asker, () => serve.runsOf(asker.caller));
  return {
    notes,
    store: {
      append: (run, event) => runAs(asker, () => store.append(run, event)),
      read: (run) => runAs(asker, () => store.read(run)),
      list: (query) => runAs(asker, () => store.list(query)),
    },
  };
};

const refusalOf = async (input: AgentServiceInput, ask: StartAsk<Asker>) => {
  const { name, cloud } = await agentIn(input)(ask.ref);
  const message = `the agent ${name} runs only on the machine of its user`;
  if (!cloud) throw fail('CONFLICT', message, { code: 'AGENT_NOT_CLOUD' });
  const { caller } = ask.caller;
  if ((caller.secondsLeft ?? Infinity) < TOKEN_MARGIN + MIN_SECONDS)
    throw fail('UNAUTHORIZED', 'the token ends too soon for a run', {
      code: 'TOKEN_ENDS_SOON',
      headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' },
    });
  return runAs(ask.caller, () => input.serve.refuseStart?.({ ...ask, caller }));
};

const secondsOf = ({ serve }: AgentServiceInput, agent: AgentDefinition, caller: AgentCaller) => {
  const ofToken = Math.max(MIN_SECONDS, (caller.secondsLeft ?? Infinity) - TOKEN_MARGIN);
  return Math.min(serve.maxSeconds?.(agent, caller) ?? MAX_SECONDS, MAX_SECONDS, ofToken);
};

const runsIn = (input: AgentServiceInput) => {
  const { pkg, log, serve, toolsOf } = input;
  const { id } = pkg.agentage;
  return createAgentRuns<Asker>({
    agentOf: agentIn(input),
    engineOf: (agent, { caller }) => serve.engineOf(agent, caller),
    toolsOf: (agent, { authorization }, signal) =>
      toolsOf(agentToolNames(id, agent), authorization, signal),
    workDirOf: (run) => join(tmpdir(), 'agentage-agents', run),
    runsOf: (asker) => readsOf(input, asker),
    ...(serve.historyOf && { historyOf: ({ caller }) => serve.historyOf!(caller) }),
    keyScopeOf: ({ caller }) => caller.sub,
    maxSeconds: (agent, { caller }) => secondsOf(input, agent, caller),
    maxLive: serve.maxLive ?? 2,
    ...(serve.maxLiveOfCaller !== undefined && { maxLiveOfCaller: serve.maxLiveOfCaller }),
    where: 'cloud',
    log,
  });
};

// A label is a short text in a table cell.
const MODEL_LABEL_MAX = 40;

// A fault of the extension, or a bad label, leaves the row with no label.
const labelOf = (serve: ServeAgents, agent: AgentFile): string | undefined => {
  try {
    const label = serve.modelLabelOf?.(agent);
    if (typeof label !== 'string') return undefined;
    const trimmed = label.trim();
    if (trimmed === '') return undefined;
    return trimmed.slice(0, MODEL_LABEL_MAX);
  } catch {
    return undefined;
  }
};

// From the agent files of the package, so a part that serves no run can list them too.
export const rowsIn =
  (dir: string, pkg: ExtensionPackage) =>
  async (id = pkg.agentage.id) =>
    (await agentsOf(dir, pkg)).map((a) => agentRowOf(id, a));

export const createAgentService = (input: AgentServiceInput) => {
  const { dir, pkg, serve } = input;
  const runs = runsIn(input);
  const rows = rowsIn(dir, pkg);
  // The list of the routes adds the label of the model; the document keeps `rows`.
  const labeled = async (id = pkg.agentage.id) =>
    (await agentsOf(dir, pkg)).map((agent) => {
      const row = agentRowOf(id, agent);
      const label = labelOf(serve, agent);
      return label ? { ...row, modelLabel: label } : row;
    });
  const routes = createAgentRoutes<Asker>({
    agents: { rows: labeled, find: agentIn(input) },
    runner: runs.runner,
    engine: async (asker) => runAs(asker, () => serve.stateOf(asker.caller)),
    callerOf: askerOf,
    runsOf: (asker) => readsOf(input, asker),
    start: (ask) => runAs(ask.caller, () => runs.start(ask)),
    refuseStart: (ask) => refusalOf(input, ask),
    guard: guardOf(input),
    hostRuns: false,
  });
  return { routes, rows, stop: runs.stop };
};
