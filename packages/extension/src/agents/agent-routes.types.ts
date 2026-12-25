import { type Request, type RequestHandler } from 'express';
import { type StartRefusal } from './agent-refusal.js';
import { type AgentRow } from './agent-row.schema.js';
import { type RunReads } from './agent-run-rows.js';
import { type AgentRef, type StartRun } from './agent-run.schema.js';
import { type AgentRunner, type RunStatus } from './runner.types.js';

export interface StartedRun {
  id: string;
  agent: string;
  version: string;
  status: RunStatus;
  session: string | null;
}

// Who gets the text of a run, for a client to show before the first one.
export interface EngineState {
  provider: string;
  ready: boolean;
  // Why it is not ready, for a client to act on; `problem` is the same for a person.
  code?: string;
  problem?: string;
}

export interface StartAsk<Caller> {
  ref: AgentRef;
  body: StartRun;
  caller: Caller;
  // The Idempotency-Key of the request; the start scopes it to the caller.
  key?: string;
}

// Both reject with `refuse('AGENT_NOT_FOUND', ...)` for an id or a name that is not there.
export interface AgentsPort {
  rows(id: string): Promise<AgentRow[]>;
  find(ref: AgentRef): Promise<{ cite?: boolean }>;
}

// An ended run is read from the store of its caller, so this needs only the live ones.
export type LiveRunner = Pick<AgentRunner, 'handle' | 'subscribe'>;

export interface AgentRoutesDeps<Caller> {
  agents: AgentsPort;
  // Gives the live events and the handle of a run, only after `runsOf` gave its record.
  runner: LiveRunner;
  engine(caller: Caller): Promise<EngineState>;
  // Names the caller of a request, or throws the refusal of one it does not know.
  callerOf(req: Request): Caller;
  // The runs that this caller may read.
  runsOf(caller: Caller): RunReads;
  // Resolves when the store has the first event of the run.
  start(ask: StartAsk<Caller>): Promise<StartedRun>;
  // Asked before each start, also of a repeated key; undefined lets it go on.
  refuseStart?(ask: StartAsk<Caller>): Promise<StartRefusal | undefined>;
  // Runs before each path of one extension, not before `GET /agent/_runs`.
  guard?: RequestHandler;
  hostRuns?: false; // In the service of one extension: no `GET /agent/_runs`.
}

export interface RunsOfRequest {
  runner: LiveRunner;
  // The runs that the caller of the request may read.
  readsOf(req: Request): RunReads;
}
