import { type AgentTools, createAgentService } from '../agents/agent-service.js';
import { remoteToolHandlers } from '../agents/remote-tools.js';
import { type ServeAgents } from '../api/agents-registry.js';
import { bearerIn } from '../auth/caller-scope.js';
import { MAIN_URL_ENV } from '../host/main-url.js';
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
  const { dir, pkg, base, agentTools: tools, mainUrl } = input;
  const { log, tokenCheck } = base;
  if (!serve || !tokenCheck || !tools) return undefined;
  const { id } = pkg.agentage;
  // The worker is mounted after the mcp part, the api before it.
  const near = part === 'api' || tools.length > 0;
  const toolsOf = near ? nearTools({ id, tools, log, tokenCheck }) : farTools(id, mainUrl);
  return createAgentService({ dir, pkg, log, tokenCheck, toolsOf, serve });
};
