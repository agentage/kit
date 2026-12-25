import {
  type AgentDefinition,
  type AgentRunner,
  agentToolNames,
  createRunner,
  newRunId,
  type RunHandle,
  type RunSpec,
  type RunStatus,
  type RunStore,
} from '@agentage/extension/agents';
import { mcpPathOf } from '@agentage/extension/internal';
import { type HostEngine, hostEngine } from './agent-engine.js';
import { readAgent } from './agent-lookup.js';
import { refuse } from './agent-refusal.js';
import { type AgentRef, type StartRun } from './agent-run.schema.js';
import { noteOf, type RunNotes } from './agent-run-rows.js';
import { createAgentTools } from './agent-tools.js';
import { withWorkDir, workDirOf } from './agent-work-dir.js';
import { hostSdk, type LoadSdk } from './agent/copilot-sdk.js';
import { createRunHistory, questionOf } from './agent/run-history.js';
import { createFileRunStore } from './agent/run-store.file.js';
import { type Entries } from './entries.js';
import { recentKeys } from './recent-keys.js';
import { stopsNow } from './stopping.js';
import { type SupervisorDeps } from './supervisor.js';

export interface StartedRun {
  id: string;
  agent: string;
  version: string;
  status: RunStatus;
  session: string | null;
}

// Who gets the text of a run, for a client to show before the first one.
export interface EngineState {
  provider: HostEngine['provider'];
  ready: boolean;
  problem?: string;
}

export interface AgentRuns {
  runner: AgentRunner;
  store: RunStore;
  notes: RunNotes;
  start(ref: AgentRef, body: StartRun, key?: string): Promise<StartedRun>;
  engine(): Promise<EngineState>;
  // Cancels each run that has not ended, and waits for its engine and its work folder.
  stop(): Promise<void>;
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

const specOf = (
  { deps }: AgentRunsDeps,
  agent: AgentDefinition,
  { input, session }: StartRun,
  own: Pick<RunSpec, 'model' | 'workDir' | 'history'>
): RunSpec => {
  const { id } = agent.extension;
  const url = new URL(mcpPathOf(id), deps.origin()).href;
  return {
    agent,
    input,
    ...(session && { session }),
    tools: { kind: 'mcp', url, allow: agentToolNames(id, agent) },
    limits: agent.limits,
    ...own,
  };
};

// The runs that start or have not ended, so a stop of the daemon ends each one.
const liveRuns = () => {
  const starting = new Set<Promise<unknown>>();
  const live = new Set<RunHandle>();
  const track = <T>(run: Promise<T>): Promise<T> => {
    starting.add(run);
    return run.finally(() => starting.delete(run));
  };
  const keep = (handle: RunHandle): void => {
    live.add(handle);
    void handle.done.finally(() => live.delete(handle));
  };
  const stop = async (): Promise<void> => {
    await Promise.allSettled(starting);
    await Promise.all([...live].map((handle) => handle.cancel()));
  };
  return { track, keep, stop };
};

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

// One runner for the daemon; the records of its runs are in <config>/runs.
export const createAgentRuns = (at: AgentRunsDeps): AgentRuns => {
  const { deps, entries, notes } = at;
  const { configDir, stopping } = deps;
  const { host, engine } = engineFor(at);
  const store = createFileRunStore({ dir: configDir, notes });
  const runner = createRunner({ engine, store });
  const past = createRunHistory(configDir, store);
  const live = liveRuns();
  const once = recentKeys<Omit<StartedRun, 'status'>>();

  // A run that started goes on: a full disk costs the next question its history.
  const remember = (id: string, { session, input }: StartRun): Promise<void> =>
    past
      .keep(id, session, questionOf(input))
      .catch((err: Error) => deps.log.warn('a turn was not kept', { reason: err.message }));

  const readyAgent = async (ref: AgentRef): Promise<AgentDefinition> => {
    const agent = await readAgent(entries, ref);
    const problem = await host.problem();
    if (problem !== undefined) throw refuse('ENGINE_UNAVAILABLE', problem);
    return agent;
  };

  const handleOf = async (id: string, spec: RunSpec): Promise<RunHandle> => {
    try {
      return (await runner.start(spec, id)).handle;
    } catch (err) {
      notes.delete(id);
      throw err;
    }
  };

  const begin = async (ref: AgentRef, body: StartRun) => {
    const agent = await readyAgent(ref);
    const { session = null } = body;
    const name = `${ref.id}/${ref.name}`;
    const model = host.modelOf(agent);
    const history = await past.turnsOf({ session, agent: name, provider: model.provider });
    if (stopping.signal.aborted) throw stopsNow();
    const id = newRunId();
    const own = { model, workDir: workDirOf(configDir, id), history };
    // Before the start: the store writes the note with the first event.
    notes.set(id, noteOf(body));
    live.keep(await handleOf(id, specOf(at, agent, body, own)));
    await remember(id, body);
    return { id, agent: name, version: agent.extension.version, session };
  };

  const start: AgentRuns['start'] = async (ref, body, key) => {
    const make = () => live.track(begin(ref, body));
    const { session, ...run } = await (key ? once(`${ref.id}/${ref.name} ${key}`, make) : make());
    return { ...run, status: (await store.read(run.id))?.status ?? 'queued', session };
  };

  const stop = () => live.stop().then(engine.idle);
  return { runner, store, notes, start, engine: () => stateOf(host), stop };
};
