import { createAgentForward } from '../agents/agent-forward.js';
import { type AgentTools, createAgentService, rowsIn } from '../agents/agent-service.js';
import { remoteToolHandlers } from '../agents/remote-tools.js';
import { type ServeAgents } from '../api/agents-registry.js';
import { bearerIn } from '../auth/caller-scope.js';
import { MAIN_URL_ENV, WORKER_URL_ENV } from '../host/main-url.js';
import { boundTools } from '../mcp/bound-tools.js';
import { partTargetAt } from '../mcp-client/part-client.js';
import { type RunnerInput } from './part-mounts.js';

type OwnTools = Parameters<typeof boundTools>[0];

const nearTools =
  (own: OwnTools): AgentTools =>
  (names, authorization) => ({
    kind: 'handlers',
    tools: boundTools(own, names, authorization),
  });

// The main service checks the token of the caller again at each call.
const farTools = (id: string, mainUrl?: string): AgentTools => {
  if (!mainUrl)
    throw new Error(`a worker that serves agents needs ${MAIN_URL_ENV}: the tools are not here`);
  const target = partTargetAt(id, mainUrl);
  return (allow, authorization, signal) =>
    remoteToolHandlers({ target, token: bearerIn(authorization) ?? '', allow, signal });
};

// Only where a token names the caller, and never in a child of the daemon, which runs the agents itself.
export const agentsIn = (input: RunnerInput, part: 'api' | 'worker', serve?: ServeAgents) => {
  const { dir, pkg, base, agentTools: tools, toolsAway, mainUrl } = input;
  const { log, tokenCheck } = base;
  if (!serve || !tokenCheck || !tools) return undefined;
  const { id } = pkg.agentage;
  const near = part === 'api' || !toolsAway;
  const toolsOf = near ? nearTools({ id, tools, log, tokenCheck }) : farTools(id, mainUrl);
  return createAgentService({ dir, pkg, log, tokenCheck, toolsOf, serve });
};

// The same condition as `agentsIn`; the rows are listed also when the worker is away.
export const forwardIn = ({ workerHere, workerUrl, agentTools, ...input }: RunnerInput) => {
  const { dir, pkg, base } = input;
  const { log, tokenCheck } = base;
  if (!tokenCheck || !agentTools) return undefined;
  const rows = rowsIn(dir, pkg);
  // The worker part mounts the same paths on the app of this process.
  if (workerHere) return { rows, routes: undefined, stop: undefined };
  if (!workerUrl) log.warn(`${WORKER_URL_ENV} is not set: each request to an agent is a 503`);
  return { rows, ...createAgentForward({ pkg, log, tokenCheck, workerUrl }) };
};
