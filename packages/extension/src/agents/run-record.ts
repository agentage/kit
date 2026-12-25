import {
  type FinalEvent,
  isFinalEvent,
  type RunEvent,
  type RunStarted,
  type Usage,
} from './run-event.schema.js';
import { type RunRecord, type RunStatus, type RunSummary } from './runner.types.js';

export const NO_USAGE: Usage = {
  turns: 0,
  toolCalls: 0,
  toolErrors: 0,
  tokensIn: 0,
  tokensOut: 0,
  credits: 0,
};

export const nextStatus = (status: RunStatus, event: RunEvent): RunStatus => {
  if (isFinalEvent(event)) return event.type.slice('run.'.length) as RunStatus;
  if (event.type === 'input.required') return 'waiting';
  return event.type === 'usage' ? status : 'running';
};

export type UsageEvent = Extract<RunEvent, { type: 'usage' }>;

export const usageOf = ({ type: _type, seq: _seq, at: _at, ...usage }: UsageEvent): Usage => usage;

const startOf = ({ type: _type, seq: _seq, at: startedAt, ...rest }: RunStarted) => ({
  ...rest,
  startedAt,
});

const endOf = ({ type: _type, seq: _seq, at: endedAt, ...rest }: FinalEvent) => ({
  ...rest,
  endedAt,
});

// The record of a run is its events: a store keeps only them. Undefined with no run.started.
export const recordOf = (events: RunEvent[]): RunRecord | undefined => {
  const [first] = events;
  if (first?.type !== 'run.started') return undefined;
  const used = events.findLast((event) => event.type === 'usage');
  const final = events.find(isFinalEvent);
  return {
    ...startOf(first),
    status: events.reduce<RunStatus>(nextStatus, 'queued'),
    usage: used ? usageOf(used) : NO_USAGE,
    ...(final && endOf(final)),
    events: [...events],
  };
};

export const summaryOf = ({ events: _events, output: _output, ...row }: RunRecord): RunSummary =>
  row;
