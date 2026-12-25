import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  RUN_ID,
  type RunEvent,
  RunEventSchema,
  type RunSummary,
  UsageSchema,
} from '@agentage/extension/agents';
import { z } from 'zod';
import { RUN_TRIGGERS } from '../agent-run.schema.js';
import { type RunNote } from '../agent-run-rows.js';
import { readJsonFile, writeJsonFile } from '../json-file.js';

// The only shape that reaches a path, so an id cannot climb out of the folder.
export const isRunId = (run: string): boolean => RUN_ID.test(run);

const text = z.string();

// What a list needs of run.json; a key that is not here (ms) is dropped.
export const SummarySchema = z.object({
  run: text.regex(RUN_ID),
  agent: text,
  version: text,
  hash: text,
  where: text,
  model: z.object({ provider: text, name: text }),
  status: text,
  usage: UsageSchema,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  error: text.optional(),
  message: text.optional(),
  limit: text.optional(),
});

export const NoteSchema = z.object({ trigger: z.enum(RUN_TRIGGERS), title: text.optional() });

// What a later run of the same session needs; not in run.json, whose note goes into the lists.
export const TurnSchema = z.object({ session: text, question: text });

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
  const turnFile = (run: string) => join(root, run, 'turn.json');

  const ids = async (): Promise<string[]> => {
    const found = await readdir(root, { withFileTypes: true }).catch(orElse([]));
    return found.flatMap((entry) => (entry.isDirectory() && isRunId(entry.name) ? entry.name : []));
  };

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
  const readSummary = (run: string): Promise<unknown> =>
    readJsonFile<unknown>(summaryFile(run), undefined).catch(() => undefined);

  const writeSummary = (run: string, row: RunSummary & Partial<RunNote>): Promise<void> => {
    const ms = row.endedAt && Date.parse(row.endedAt) - Date.parse(row.startedAt);
    return writeJsonFile(summaryFile(run), { ...row, ...(ms !== undefined && { ms }) }, 0o600);
  };

  const readTurn = (run: string): Promise<unknown> =>
    readJsonFile<unknown>(turnFile(run), undefined).catch(() => undefined);

  const writeTurn = (run: string, turn: z.infer<typeof TurnSchema>): Promise<void> =>
    writeJsonFile(turnFile(run), turn, 0o600);

  return { ids, readEvents, appendEvent, readSummary, writeSummary, readTurn, writeTurn };
};

export type RunFiles = ReturnType<typeof runFiles>;
