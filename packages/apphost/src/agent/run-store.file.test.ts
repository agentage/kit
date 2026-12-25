import { appendFile, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createMemoryRunStore,
  RUN_ID,
  type RunEvent,
  RunEventSchema,
  type RunStore,
} from '@agentage/extension/agents';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileRunStore } from './run-store.file.js';

// An event before the store stamps it; the schema checks it in `stamped`.
type Body = { type: RunEvent['type']; [field: string]: unknown };

const at = '2026-01-01T00:00:00.000Z';
const usage = { turns: 1, toolCalls: 0, toolErrors: 0, tokensIn: 0, tokensOut: 0, credits: 0 };
const idOf = (n: number) => `run_${String(n).padStart(12, '0')}`;
const started = (n: number, agent = 'probe/ask'): Body => ({
  type: 'run.started',
  run: idOf(n),
  agent,
  version: '1.0.0',
  hash: 'sha256:a',
  where: 'local',
  model: { provider: 'fake', name: 'echo' },
});
const completed: Body = { type: 'run.completed', output: 'done', usage };
const stamped = (bodies: Body[]): RunEvent[] =>
  bodies.map((body, index) => RunEventSchema.parse({ ...body, seq: index + 1, at }));
const put = async (store: RunStore, n: number, bodies: Body[]) => {
  for (const event of stamped(bodies)) await store.append(idOf(n), event);
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'run-store-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const fileStore = () => createFileRunStore({ dir });
const fileOf = (n: number, name: string) => join(dir, 'runs', idOf(n), name);

describe.each([
  ['memory', createMemoryRunStore],
  ['file', fileStore],
])('the %s run store', (_name, create) => {
  it('lists the newest first with a cursor, by agent', async () => {
    const store = create();
    await put(store, 1, [started(1)]);
    await put(store, 2, [started(2, 'x/y')]);
    await put(store, 3, [started(3)]);
    const page = await store.list({ agent: 'probe/ask', limit: 1 });
    expect(page.runs.map(({ run }) => run)).toEqual([idOf(3)]);
    const next = await store.list({ agent: 'probe/ask', cursor: page.nextCursor, limit: 1 });
    expect(next).toEqual({ runs: [expect.objectContaining({ run: idOf(1) })] });
    expect(next.runs[0]).not.toHaveProperty('events');
    expect(await store.read('run_x')).toBeUndefined();
    const bad = store.list({ cursor: '?', limit: 1 });
    await expect(bad).rejects.toMatchObject({ reason: 'cursor-invalid', code: 'VALIDATION_ERROR' });
  });

  it('gives the record of an ended run, and pages over three pages', async () => {
    const store = create();
    for (const n of [1, 2, 3, 4, 5]) await put(store, n, [started(n), completed]);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 3; pages += 1) {
      const page = await store.list({ cursor, limit: 2 });
      seen.push(...page.runs.map(({ run }) => run));
      cursor = page.nextCursor;
    }
    expect(cursor).toBeUndefined();
    expect(seen).toEqual([5, 4, 3, 2, 1].map(idOf));
    expect(await store.read(idOf(1))).toMatchObject({ status: 'completed', output: 'done' });
    const [row] = (await store.list({ limit: 1 })).runs;
    expect(row).toMatchObject({ status: 'completed', usage, endedAt: at });
    expect(row).not.toHaveProperty('output');
    expect(row).not.toHaveProperty('ms');
  });
});

describe('the file run store', () => {
  it('keeps the order of appends that do not wait for each other', async () => {
    const texts = Array.from({ length: 50 }, (_, i): Body => ({
      type: 'message.delta',
      text: String(i),
    }));
    const store = fileStore();
    const events = stamped([started(1), ...texts]);
    await Promise.all(events.map((event) => store.append(idOf(1), event)));
    expect((await store.read(idOf(1)))?.events).toEqual(events);
  });

  it('writes files that only the user can read, and a summary', async () => {
    await put(fileStore(), 1, [started(1), completed]);
    const mode = async (path: string) => (await stat(path)).mode & 0o777;
    expect(await mode(join(dir, 'runs'))).toBe(0o700);
    expect(await mode(join(dir, 'runs', idOf(1)))).toBe(0o700);
    expect(await mode(fileOf(1, 'events.jsonl'))).toBe(0o600);
    expect(await mode(fileOf(1, 'run.json'))).toBe(0o600);
    const summary = JSON.parse(await readFile(fileOf(1, 'run.json'), 'utf8')) as object;
    expect(summary).toMatchObject({ run: idOf(1), status: 'completed', ms: 0 });
  });

  it('reads the old runs after a restart, an unfinished one as failed', async () => {
    const first = fileStore();
    await put(first, 1, [started(1), completed]);
    await put(first, 2, [started(2), { type: 'input.required', request: 'r', kind: 'review' }]);
    expect((await first.list({ limit: 9 })).runs[0]).toMatchObject({ status: 'waiting' });
    const files = () =>
      Promise.all(['events.jsonl', 'run.json'].map((n) => readFile(fileOf(2, n))));
    const before = await files();
    const store = fileStore();
    const failed = { status: 'failed', error: 'internal' };
    expect(await store.read(idOf(2))).toMatchObject(failed);
    const { runs } = await store.list({ limit: 9 });
    expect(runs).toEqual([
      expect.objectContaining({ run: idOf(2), ...failed }),
      expect.objectContaining({ run: idOf(1), status: 'completed' }),
    ]);
    expect(await files()).toEqual(before);
  });

  it('skips and counts a broken line, and does not need run.json', async () => {
    await put(fileStore(), 1, [started(1)]);
    await appendFile(fileOf(1, 'events.jsonl'), '{"type":"mess\n{"type":"other"}\n');
    await writeFile(fileOf(1, 'run.json'), 'half');
    const store = fileStore();
    expect((await store.read(idOf(1)))?.events).toHaveLength(1);
    expect(store.brokenLines(idOf(1))).toBe(2);
    expect((await store.list({ limit: 9 })).runs).toHaveLength(1);
  });

  it('takes the run ids that the run.started event takes', async () => {
    expect(RUN_ID.test(idOf(1))).toBe(true);
    await put(fileStore(), 1, [started(1), completed]);
    expect((await fileStore().read(idOf(1)))?.run).toMatch(RUN_ID);
  });

  it('skips a plain file that is named like a run', async () => {
    const store = fileStore();
    await put(store, 1, [started(1)]);
    await writeFile(join(dir, 'runs', idOf(2)), 'stray');
    expect((await store.list({ limit: 9 })).runs.map(({ run }) => run)).toEqual([idOf(1)]);
  });

  it('reads the events when run.json has another shape', async () => {
    await put(fileStore(), 1, [started(1), completed]);
    await put(fileStore(), 2, [started(2), completed]);
    await writeFile(fileOf(1, 'run.json'), JSON.stringify({ endedAt: at }));
    const { runs } = await fileStore().list({ limit: 9 });
    expect(runs).toEqual([
      expect.objectContaining({ run: idOf(2) }),
      expect.objectContaining({ run: idOf(1), status: 'completed' }),
    ]);
  });

  it('lists nothing before the first run', async () => {
    expect(await fileStore().list({ limit: 1 })).toEqual({ runs: [] });
  });

  it('refuses a run id that could leave the folder', async () => {
    const store = fileStore();
    const [event] = stamped([started(1)]);
    for (const run of ['../../x', 'run_00000000000/', `${idOf(1)}/..`]) {
      await expect(store.append(run, event!)).rejects.toMatchObject({ reason: 'run-unknown' });
      expect(await store.read(run)).toBeUndefined();
    }
    expect(await readdir(dir)).toEqual([]);
  });
});
