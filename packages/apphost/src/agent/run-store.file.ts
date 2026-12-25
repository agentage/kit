import {
  isFinalEvent,
  recordOf,
  type RunEvent,
  RunnerError,
  type RunQuery,
  type RunRecord,
  type RunStore,
  type RunSummary,
  summaryOf,
} from '@agentage/extension/agents';
import { type RunNotes } from '@agentage/extension/internal';
import { type Queue, serialQueue } from '../queue.js';
import { isRunId, NoteSchema, type RunFiles, runFiles, SummarySchema } from './run-store.disk.js';

export interface FileRunStore extends RunStore {
  // The lines of the events file that the last read of this run skipped.
  brokenLines(run: string): number;
}

// The events that decide a summary: the start, the last usage and the last other one.
interface Head {
  first?: RunEvent;
  used?: RunEvent;
  last?: RunEvent;
}

const headOf = (head: Head, event: RunEvent): Head => {
  if (event.type === 'run.started') return { ...head, first: event };
  return event.type === 'usage' ? { ...head, used: event } : { ...head, last: event };
};

const summaryOfHead = ({ first, used, last }: Head): RunSummary | undefined => {
  const record = recordOf([first, used, last].filter((event) => event !== undefined));
  return record && summaryOf(record);
};

interface Writer {
  queue: Queue;
  head?: Head;
}

const writerFor = (files: RunFiles, notes?: RunNotes) => {
  const open = new Map<string, Writer>();

  const write = async (writer: Writer, run: string, event: RunEvent): Promise<void> => {
    writer.head ??= (await files.readEvents(run)).events.reduce(headOf, {});
    const before = JSON.stringify(summaryOfHead(writer.head));
    await files.appendEvent(run, event);
    writer.head = headOf(writer.head, event);
    const row = summaryOfHead(writer.head);
    if (row && JSON.stringify(row) !== before)
      await files.writeSummary(run, { ...row, ...notes?.get(run) });
    if (isFinalEvent(event)) open.delete(run);
  };

  return (run: string, event: RunEvent): Promise<void> => {
    const writer = open.get(run) ?? { queue: serialQueue() };
    open.set(run, writer);
    return writer.queue(() => write(writer, run, event));
  };
};

// A run of an earlier process with no end: shown as failed, the files stay as they are.
const unfinished = (record: RunRecord): RunRecord => ({
  ...record,
  status: 'failed',
  error: 'internal',
  message: 'The run did not end: its process stopped',
});

const encode = (run: string): string => Buffer.from(run).toString('base64url');

const newestFirst = (a: RunSummary, b: RunSummary): number =>
  b.startedAt.localeCompare(a.startedAt) || b.run.localeCompare(a.run);

const pageOf = (rows: RunSummary[], { agent, cursor, limit }: RunQuery) => {
  const sorted = rows.toSorted(newestFirst);
  const at = cursor === undefined ? -1 : sorted.findIndex(({ run }) => encode(run) === cursor);
  if (cursor !== undefined && at < 0) throw new RunnerError('cursor-invalid', 'Invalid cursor');
  const found = sorted.slice(at + 1).filter((row) => !agent || row.agent === agent);
  const runs = found.slice(0, limit);
  const last = found.length > limit ? runs.at(-1) : undefined;
  return { runs, ...(last && { nextCursor: encode(last.run) }) };
};

// mine: the runs that this store appended to, so the ones that can still be running.
const readerFor = (files: RunFiles, mine: ReadonlySet<string>) => {
  const broken = new Map<string, number>();

  const read = async (run: string): Promise<RunRecord | undefined> => {
    if (!isRunId(run)) return undefined;
    const found = await files.readEvents(run);
    broken.set(run, found.broken);
    const record = recordOf(found.events);
    // Asked after the file was read: a run that started meanwhile is already in the set.
    return record && !record.endedAt && !mine.has(run) ? unfinished(record) : record;
  };

  // run.json is a cache, trusted only for an ended run or one of this process.
  const rowOf = async (run: string): Promise<RunSummary[]> => {
    const cached = SummarySchema.safeParse(await files.readSummary(run)).data;
    if (cached && (cached.endedAt || mine.has(run))) return [cached as RunSummary];
    const record = await read(run);
    return record ? [summaryOf(record)] : [];
  };

  const rows = async (): Promise<RunSummary[]> => {
    const found: RunSummary[] = [];
    // One at a time: a long history must not use up the file handles.
    for (const run of await files.ids()) found.push(...(await rowOf(run)));
    return found;
  };

  return { read, rows, brokenLines: (run: string) => broken.get(run) ?? 0 };
};

export interface FileRunStoreOptions {
  dir: string;
  // Kept in run.json beside the summary: the events do not have them.
  notes?: RunNotes;
}

// The notes of every run on disk; a folder that cannot be read costs the notes, never the daemon.
export const readRunNotes = async (dir: string): Promise<RunNotes> => {
  const files = runFiles(dir);
  const notes: RunNotes = new Map();
  for (const run of await files.ids().catch(() => [])) {
    const { data } = NoteSchema.safeParse(await files.readSummary(run));
    if (data) notes.set(run, data);
  }
  return notes;
};

// Run records under <dir>/runs. One process writes a folder at a time.
export const createFileRunStore = ({ dir, notes }: FileRunStoreOptions): FileRunStore => {
  const files = runFiles(dir);
  const write = writerFor(files, notes);
  const mine = new Set<string>();
  const { read, rows, brokenLines } = readerFor(files, mine);
  return {
    append: async (run, event) => {
      if (!isRunId(run)) throw new RunnerError('run-unknown', 'Invalid run id');
      mine.add(run);
      await write(run, event);
    },
    read,
    list: async (query) => pageOf(await rows(), query),
    brokenLines,
  };
};
