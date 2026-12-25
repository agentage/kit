import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type RunEvent, RunEventSchema, type RunSummary } from '@agentage/extension/agents';
import { readJsonFile, writeJsonFile } from '../json-file.js';

// The only shape that reaches a path, so an id cannot climb out of the folder.
const RUN_ID = /^run_[0-9a-f]{12}$/;
export const isRunId = (run: string): boolean => RUN_ID.test(run);

export type StoredSummary = RunSummary & { ms?: number };

const orElse =
  <T>(fallback: T) =>
  (err: unknown): T => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  };

const parseLine = (line: string): RunEvent[] => {
  try {
    const parsed = RunEventSchema.safeParse(JSON.parse(line));
    return parsed.success ? [parsed.data] : [];
  } catch {
    return [];
  }
};

export const runFiles = (dir: string) => {
  const root = join(dir, 'runs');
  const eventsFile = (run: string) => join(root, run, 'events.jsonl');
  const summaryFile = (run: string) => join(root, run, 'run.json');

  const ids = async (): Promise<string[]> =>
    (await readdir(root).catch(orElse<string[]>([]))).filter(isRunId);

  const readEvents = async (run: string) => {
    const text = await readFile(eventsFile(run), 'utf8').catch(orElse(''));
    const lines = text.split('\n').filter(Boolean);
    const events = lines.flatMap(parseLine);
    return { events, broken: lines.length - events.length };
  };

  const appendEvent = async (run: string, event: RunEvent): Promise<void> => {
    await mkdir(join(root, run), { recursive: true, mode: 0o700 });
    await appendFile(eventsFile(run), `${JSON.stringify(event)}\n`, { mode: 0o600 });
  };

  // Undefined also for a file that cannot be parsed: the events are the truth.
  const readSummary = (run: string): Promise<StoredSummary | undefined> =>
    readJsonFile<StoredSummary | undefined>(summaryFile(run), undefined).catch(() => undefined);

  const writeSummary = (run: string, row: RunSummary): Promise<void> => {
    const ms = row.endedAt && Date.parse(row.endedAt) - Date.parse(row.startedAt);
    return writeJsonFile(summaryFile(run), { ...row, ...(ms !== undefined && { ms }) }, 0o600);
  };

  return { ids, readEvents, appendEvent, readSummary, writeSummary };
};

export type RunFiles = ReturnType<typeof runFiles>;
