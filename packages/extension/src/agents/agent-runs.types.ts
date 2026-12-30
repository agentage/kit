import { type Log } from '../log/log.js';
import { type LiveRunner, type StartAsk, type StartedRun } from './agent-routes.types.js';
import { type RunReads } from './agent-run-rows.js';
import { type AgentRef, type StartRun } from './agent-run.schema.js';
import {
  type AgentDefinition,
  type AgentEngine,
  type RunSpec,
  type ToolBinding,
  type Turn,
} from './runner.types.js';

export interface RunEngine {
  engine: AgentEngine;
  model: RunSpec['model'];
}

type Provider = RunSpec['model']['provider'];
type Conversation = { session: string | null; agent: string; provider: Provider };

export interface RunHistory {
  // The earlier turns, oldest first; an agent is named as in a record: <extension>/<agent>.
  turnsOf(of: Conversation): Promise<Turn[]>;
  // Called when the run has started; a failure costs the next run its history, never this one.
  keep(run: string, body: StartRun): Promise<void>;
}

export interface AgentRunsDeps<Caller> {
  // Rejects with `refuse(...)` for an agent that is not there or cannot be used.
  agentOf(ref: AgentRef, caller: Caller): Promise<AgentDefinition>;
  // Asked once for each run, which can still be refused: the engine takes its resources in `start`.
  engineOf(agent: AgentDefinition, caller: Caller): RunEngine | Promise<RunEngine>;
  // Its names are exactly the ones of agentToolNames. The signal aborts when the run ends.
  toolsOf(
    agent: AgentDefinition,
    caller: Caller,
    signal: AbortSignal
  ): ToolBinding | Promise<ToolBinding>;
  // The folder of a run; the engine that `engineOf` gives makes and removes it.
  workDirOf(run: string): string;
  // Resolves when each engine has stopped and its folder is gone; `stop` waits for it.
  idle?(): Promise<void>;
  // Where the runs of this caller are written; the same as `runsOf` of the routes, or wider.
  runsOf(caller: Caller): RunReads;
  // Callers with the same scope share the run of an Idempotency-Key, so also a store.
  keyScopeOf(caller: Caller): string;
  // Of this caller only: two callers can use the same name for a session.
  historyOf?(caller: Caller): RunHistory;
  // The most seconds that a run may have now; it only lowers the limit of the agent.
  maxSeconds?(agent: AgentDefinition, caller: Caller): number | undefined;
  // The most runs that may be live in this process; a start over it is a 429.
  maxLive?: number;
  // The most live runs of the callers with one key scope; a start over it is a 429.
  maxLiveOfCaller?: number;
  // Asked right before each run starts; throws when the host lets none start any more.
  assertOpen?(): void;
  where?: 'local' | 'cloud';
  log: Pick<Log, 'warn'>;
}

export interface AgentRuns<Caller> {
  // The runs that have not ended in this process; an ended one is read from its store.
  runner: LiveRunner;
  start(ask: StartAsk<Caller>): Promise<StartedRun>;
  // Lets no new run start, cancels each one that has not ended, and waits for `idle`.
  stop(): Promise<void>;
}
