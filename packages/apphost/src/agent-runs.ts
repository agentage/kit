import { join } from 'node:path';
import {
  type AgentDefinition,
  type AgentRunner,
  agentToolNames,
  createMemoryRunStore,
  createRunner,
  type RunHandle,
  type RunSpec,
  type RunStatus,
  type RunStore,
} from '@agentage/extension/agents';
import { mcpPathOf } from '@agentage/extension/internal';
import { hostEngine, type HostEngine } from './agent-engine.js';
import { readAgent } from './agent-lookup.js';
import { refuse } from './agent-refusal.js';
import { type AgentRef, type StartRun } from './agent-run.schema.js';
import { noteOf, type RunNotes } from './agent-run-rows.js';
import { createAgentTools } from './agent-tools.js';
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

export interface AgentRuns {
  runner: AgentRunner;
  store: RunStore;
  notes: RunNotes;
  start(ref: AgentRef, body: StartRun, key?: string): Promise<StartedRun>;
  // Cancels each run that has not ended.
  stop(): Promise<void>;
}

export interface AgentRunsDeps {
  deps: Pick<SupervisorDeps, 'configDir' | 'origin' | 'log' | 'stopping'>;
  entries: Entries;
  hostToken: string;
  env?: Record<string, string | undefined>;
}

const NO_ENGINE: HostEngine['engine'] = {
  start: () => Promise.reject(new Error('no agent engine')),
};

const specOf = (
  { deps }: AgentRunsDeps,
  agent: AgentDefinition,
  { input, session }: StartRun,
  model: RunSpec['model']
): RunSpec => {
  const { id } = agent.extension;
  const url = new URL(mcpPathOf(id), deps.origin()).href;
  return {
    agent,
    input,
    ...(session && { session }),
    tools: { kind: 'mcp', url, allow: agentToolNames(id, agent) },
    model,
    limits: agent.limits,
    workDir: join(deps.configDir, 'agents', id),
  };
};

// The handles of the runs that have not ended, so a stop of the daemon ends each one.
const liveRuns = (signal: AbortSignal) => {
  const live = new Set<RunHandle>();
  const keep = async (handle: RunHandle): Promise<void> => {
    live.add(handle);
    void handle.done.finally(() => live.delete(handle));
    // A stop that began while this run started did not see it.
    if (signal.aborted) await handle.cancel();
  };
  const stop = async () => void (await Promise.all([...live].map((handle) => handle.cancel())));
  return { keep, stop };
};

// One runner for the daemon; the store is in memory, so a restart of the daemon forgets the runs.
export const createAgentRuns = (at: AgentRunsDeps): AgentRuns => {
  const { deps, entries, hostToken, env = process.env } = at;
  const { signal } = deps.stopping;
  const store = createMemoryRunStore();
  const tools = createAgentTools({ origin: deps.origin, hostToken });
  const host = hostEngine(env, tools, deps.log);
  const runner = createRunner({ engine: host?.engine ?? NO_ENGINE, store });
  const notes: RunNotes = new Map();
  const live = liveRuns(signal);
  const once = recentKeys<Omit<StartedRun, 'status'>>();

  const begin = async (ref: AgentRef, body: StartRun) => {
    const agent = await readAgent(entries, ref);
    if (!host) throw refuse('ENGINE_UNAVAILABLE', 'This daemon has no engine to run agents');
    if (signal.aborted) throw stopsNow();
    const { run, handle } = await runner.start(specOf(at, agent, body, host.model));
    notes.set(run, noteOf(body));
    await live.keep(handle);
    const { version } = agent.extension;
    return { id: run, agent: `${ref.id}/${ref.name}`, version, session: body.session ?? null };
  };

  const start: AgentRuns['start'] = async (ref, body, key) => {
    const make = () => begin(ref, body);
    const { session, ...run } = await (key ? once(`${ref.id}/${ref.name} ${key}`, make) : make());
    return { ...run, status: (await store.read(run.id))?.status ?? 'queued', session };
  };

  return { runner, store, notes, start, stop: live.stop };
};
