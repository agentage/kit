import type { AgentFile } from '../agents/agent-file.js';
import type { EngineState, StartAsk } from '../agents/agent-routes.types.js';
import type { StartRefusal } from '../agents/agent-refusal.js';
import type { RunReads } from '../agents/agent-run-rows.js';
import type { RunEngine, RunHistory } from '../agents/agent-runs.types.js';
import type { AgentDefinition } from '../agents/runner.types.js';
import type { Caller } from '../auth/token-check.js';

export interface AgentCaller extends Caller {
  // The life of the token when the request came; undefined when the token does not tell.
  secondsLeft?: number | undefined;
}

export interface ServeAgents {
  // Asked once for each run, which can still be refused: the engine takes its resources in `start`.
  engineOf(agent: AgentDefinition, caller: AgentCaller): RunEngine | Promise<RunEngine>;
  // What the list of the agents shows as the engine for this caller.
  stateOf(caller: AgentCaller): EngineState | Promise<EngineState>;
  // Asked before each start, also of a repeated key; undefined lets it go on.
  refuseStart?(ask: StartAsk<AgentCaller>): Promise<StartRefusal | undefined>;
  // The runs of this caller only: what it gives here, the caller can read.
  runsOf(caller: AgentCaller): RunReads;
  // Gives and keeps the turns of a session of this caller; the kit does not limit them.
  historyOf?(caller: AgentCaller): RunHistory;
  // The most seconds of a run; it only lowers the limit of the agent and of the kit.
  maxSeconds?(agent: AgentDefinition, caller: AgentCaller): number | undefined;
  // The most live runs in this process, 2 when left out; a start over it is a 429.
  maxLive?: number;
  // The most live runs of one caller, no limit when left out; a start over it is a 429.
  maxLiveOfCaller?: number;
  // The display label of the model of an agent, the same text as in its runs.
  modelLabelOf?(agent: AgentFile): string | undefined;
}

export interface AgentsRegistrar {
  // Serves the runs of the own agents at /agent/{id} on a cloud app host; the daemon does it itself.
  serve(options: ServeAgents): void;
}

export interface ApiAgentsRegistrar extends AgentsRegistrar {
  // Hands the requests at /agent/{id} to the own worker, which serves them.
  forward(): void;
}

export interface AgentsServed {
  options?: ServeAgents;
  forward?: true;
}

export const createAgentsRegistry = () => {
  const agentsServed: AgentsServed = {};
  const register = (served: AgentsServed) => {
    if (agentsServed.options || agentsServed.forward)
      throw new Error('ctx.agents: call serve or forward, and only once');
    Object.assign(agentsServed, served);
  };
  const agents: ApiAgentsRegistrar = {
    serve: (options) => register({ options }),
    forward: () => register({ forward: true }),
  };
  return { agents, agentsServed };
};
