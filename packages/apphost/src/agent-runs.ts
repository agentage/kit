import { agentToolNames, type RunStore } from '@agentage/extension/agents';
import {
  type AgentRuns as SharedRuns,
  createAgentRuns as createSharedRuns,
  type EngineState,
  mcpPathOf,
  refuse,
  type RunNotes,
} from '@agentage/extension/internal';
import { type HostEngine, hostEngine } from './agent-engine.js';
import { readAgent } from './agent-lookup.js';
import { createAgentTools } from './agent-tools.js';
import { withWorkDir, workDirOf } from './agent-work-dir.js';
import { hostSdk, type LoadSdk } from './agent/copilot-sdk.js';
import { createRunHistory, questionOf } from './agent/run-history.js';
import { createFileRunStore } from './agent/run-store.file.js';
import { type Entries } from './entries.js';
import { stopsNow } from './stopping.js';
import { type SupervisorDeps } from './supervisor.js';

// The id of the app whose page asks; undefined for every other client.
type App = string | undefined;

export interface AgentRuns extends SharedRuns<App> {
  store: RunStore;
  notes: RunNotes;
  engine(): Promise<EngineState>;
}

export interface AgentRunsDeps {
  deps: Pick<SupervisorDeps, 'configDir' | 'origin' | 'log' | 'stopping'>;
  entries: Entries;
  hostToken: string;
  env?: Record<string, string | undefined>;
  // Of the runs before this start of the daemon.
  notes: RunNotes;
  // Gives the Copilot SDK; by default hostSdk of the config folder.
  load?: LoadSdk;
}

const stateOf = async ({ provider, problem }: HostEngine): Promise<EngineState> => {
  const reason = await problem();
  return {
    provider,
    ready: reason === undefined,
    ...(reason !== undefined && { problem: reason }),
  };
};

const engineFor = ({ deps, hostToken, env = process.env, load }: AgentRunsDeps) => {
  const tools = createAgentTools({ origin: deps.origin, hostToken });
  const { log, configDir } = deps;
  const host = hostEngine({ env, tools, log, load: load ?? hostSdk(configDir) });
  return { host, engine: withWorkDir(host.engine, log, configDir) };
};

// The runs of the one user of the daemon; their records are in <config>/runs.
export const createAgentRuns = (at: AgentRunsDeps): AgentRuns => {
  const { deps, entries, notes } = at;
  const { configDir, stopping } = deps;
  const { host, engine } = engineFor(at);
  const store = createFileRunStore({ dir: configDir, notes });
  const past = createRunHistory(configDir, store);
  const runs = createSharedRuns<App>({
    agentOf: (ref) => readAgent(entries, ref),
    engineOf: async (agent) => {
      const problem = await host.problem();
      if (problem !== undefined) throw refuse('ENGINE_UNAVAILABLE', problem);
      return { engine, model: host.modelOf(agent) };
    },
    toolsOf: (agent) => {
      const { id } = agent.extension;
      const url = new URL(mcpPathOf(id), deps.origin()).href;
      return { kind: 'mcp', url, allow: agentToolNames(id, agent) };
    },
    workDirOf: (run) => workDirOf(configDir, run),
    idle: engine.idle,
    runsOf: () => ({ store, notes }),
    // A page and the cli are the same user, so they share a key.
    keyScopeOf: () => '',
    historyOf: () => ({
      turnsOf: past.turnsOf,
      keep: (run, { session, input }) => past.keep(run, session, questionOf(input)),
    }),
    assertOpen: () => {
      if (stopping.signal.aborted) throw stopsNow();
    },
    log: deps.log,
  });
  return { ...runs, store, notes, engine: () => stateOf(host) };
};
