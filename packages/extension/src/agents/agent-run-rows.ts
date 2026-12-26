import { refuse } from './agent-refusal.js';
import {
  type HostRunsQuery,
  type RunRef,
  type RUN_TRIGGERS,
  type StartRun,
} from './agent-run.schema.js';
import { type RunRecord, type RunStore, type RunSummary } from './runner.types.js';
import { sourcesOf } from './sources.js';

const TITLE_CHARS = 80;

// What the events of a run do not have; the title never leaves this machine.
export interface RunNote {
  trigger: (typeof RUN_TRIGGERS)[number];
  title?: string;
}

export type RunNotes = Map<string, RunNote>;

// The notes are read after the store, so a store can fill them as it reads.
export interface RunReads {
  store: RunStore;
  notes: RunNotes;
}

export const noteOf = ({ input, trigger }: StartRun): RunNote => {
  const { question } = input;
  const title = typeof question === 'string' ? [...question].slice(0, TITLE_CHARS).join('') : '';
  return { trigger, ...(title && { title }) };
};

const rowOf = (notes: RunNotes, summary: RunSummary) => {
  const { run: id, agent, version, status, where, model, startedAt, endedAt, usage } = summary;
  const { trigger, ...title } = notes.get(id) ?? { trigger: 'manual' as const };
  const ms = (endedAt ? Date.parse(endedAt) : Date.now()) - Date.parse(startedAt);
  return { id, agent, version, status, trigger, where, model, startedAt, ms, usage, ...title };
};

export type RunRow = ReturnType<typeof rowOf>;

const stepsOf = ({ events }: RunRecord) => {
  const started = events.filter((event) => event.type === 'tool.started');
  return events.flatMap((event) => {
    if (event.type !== 'tool.completed') return [];
    const { call, ok, ms } = event;
    return [{ call, tool: started.find((from) => from.call === call)?.tool ?? '', ok, ms }];
  });
};

// A run of another agent is not found under this one.
export const recordFor = async (
  { store }: Pick<RunReads, 'store'>,
  { id, name, run }: RunRef
): Promise<RunRecord> => {
  const record = await store.read(run);
  if (record?.agent !== `${id}/${name}`)
    throw refuse('RUN_NOT_FOUND', `${id}/${name} has no such run`);
  return record;
};

export const detailOf = (notes: RunNotes, record: RunRecord, cite: boolean) => {
  const steps = stepsOf(record);
  const { output, error, message, limit, reason } = record;
  return {
    ...rowOf(notes, record),
    ...(output !== undefined && { output }),
    ...(error && { error, message }),
    ...(limit && { limit }),
    ...(reason && { reason }),
    ...(steps.length > 0 && { steps }),
    ...(cite && typeof output === 'string' && { sources: sourcesOf(output, record.events) }),
  };
};

// The runs of the agents of one extension.
export const readsIn = ({ store, notes }: RunReads, extension: string): RunReads => {
  const list: RunStore['list'] = async (query) => {
    const { runs, ...page } = await store.list(query);
    return { ...page, runs: runs.filter(({ agent }) => agent.startsWith(`${extension}/`)) };
  };
  return { store: { ...store, list }, notes };
};

// A host that merges lists makes the cursor of any row with it, so a kit version never changes it.
export const runCursorOf = (id: string): string => Buffer.from(id).toString('base64url');

// The cursor is found before the filters: a run that changed its status still marks its place.
export const pageOf = async ({ store, notes }: RunReads, query: HostRunsQuery) => {
  const { limit, cursor, ...filters } = query;
  const { runs } = await store.list({ limit: Number.MAX_SAFE_INTEGER });
  const all = runs.map((summary) => rowOf(notes, summary));
  const at = cursor === undefined ? -1 : all.findIndex((row) => runCursorOf(row.id) === cursor);
  if (cursor !== undefined && at < 0) throw refuse('VALIDATION_ERROR', 'Invalid cursor');
  const matches = ({ status, agent, trigger }: RunRow) =>
    (filters.status?.includes(status) ?? true) &&
    (filters.agent?.includes(agent) ?? true) &&
    (filters.trigger?.includes(trigger) ?? true);
  const rest = all.slice(at + 1).filter(matches);
  const rows = rest.slice(0, limit);
  const last = rest.length > limit ? rows.at(-1) : undefined;
  const meta = {
    nextCursor: last ? runCursorOf(last.id) : null,
    total: all.filter(matches).length,
  };
  return { rows, meta };
};
