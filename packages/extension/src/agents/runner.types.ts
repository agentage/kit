import { type AgentFile } from './agent-file.js';
import {
  type EngineEvent,
  type MODEL_PROVIDERS,
  type RUN_ERRORS,
  type RUN_LIMITS,
  type RunEvent,
  type RunStarted,
  type Usage,
} from './run-event.schema.js';

export type RunStatus =
  'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'expired';

export interface AgentDefinition extends AgentFile {
  extension: { id: string; version: string };
}

export interface BoundTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  call(args: unknown): Promise<unknown>;
}

// Given by the host, never by the file; names are as tools/list gives them: {id}_{name}.
export type ToolBinding =
  | { kind: 'mcp'; url: string; headers?: Record<string, string>; allow: string[] }
  | { kind: 'handlers'; tools: BoundTool[] };

// An earlier run of the same conversation: its question and its answer, no tool results.
export interface Turn {
  question: string;
  answer: string;
}

export interface RunSpec {
  agent: AgentDefinition;
  input: Record<string, unknown>;
  session?: string;
  // Oldest first; an engine without a memory of a session gives these to the model.
  history?: Turn[];
  tools: ToolBinding;
  model: {
    provider: (typeof MODEL_PROVIDERS)[number];
    name: string;
    baseUrl?: string;
    apiKey?: string;
  };
  limits: { turns: number; seconds: number; credits: number };
  workDir: string;
}

export interface RunResult {
  status: RunStatus;
  output?: unknown;
  usage: Usage;
  error?: (typeof RUN_ERRORS)[number];
  message?: string;
  limit?: (typeof RUN_LIMITS)[number];
  // Why a run was cancelled, when not by its user.
  reason?: string | undefined;
}

export interface RunHandle {
  answer(request: string, value: string): Promise<void>;
  cancel(reason?: string): Promise<void>;
  done: Promise<RunResult>;
  // Of an engine whose `done` can settle before it has stopped: it no longer writes to workDir.
  stopped?: Promise<void>;
}

// A usage event at the start of each turn, with that turn counted, lets the runner stop in time.
export interface AgentEngine {
  start(spec: RunSpec, emit: (event: EngineEvent) => void): Promise<RunHandle>;
}

export interface RunSummary
  extends Omit<RunStarted, 'type' | 'seq' | 'at'>, Omit<RunResult, 'output'> {
  startedAt: string;
  endedAt?: string;
}

export interface RunRecord extends RunSummary {
  output?: unknown;
  events: RunEvent[];
}

export interface RunQuery {
  agent?: string;
  cursor?: string;
  limit: number;
}

export interface RunStore {
  append(run: string, event: RunEvent): Promise<void>;
  read(run: string): Promise<RunRecord | undefined>;
  list(query: RunQuery): Promise<{ runs: RunSummary[]; nextCursor?: string }>;
}

export interface Subscription {
  // False: the run is not in this process, and every stored event was already given.
  live: boolean;
  close(): void;
}

export interface AgentRunner {
  // A host that needs the id before the start, for a folder of the run, gives one of newRunId.
  start(spec: RunSpec, run?: string): Promise<{ run: string; handle: RunHandle }>;
  // The handle of a run that has not ended in this process.
  handle(run: string): RunHandle | undefined;
  // The events with a seq over `after`, then each new one, in order.
  subscribe(
    run: string,
    listener: (event: RunEvent) => void,
    after?: number
  ): Promise<Subscription>;
}
