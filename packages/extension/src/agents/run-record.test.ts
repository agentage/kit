import { describe, expect, it } from 'vitest';
import { createMemoryRunStore } from './memory-run-store.js';
import { type RunEvent, type RunEventBody, RunEventSchema } from './run-event.schema.js';
import { nextStatus, NO_USAGE, recordOf } from './run-record.js';

const at = '2026-01-01T00:00:00.000Z';
const started = (id: number, agent = 'probe/ask'): RunEventBody => ({
  type: 'run.started',
  run: `run_${String(id).padStart(12, '0')}`,
  agent,
  version: '1.0.0',
  hash: 'sha256:a',
  where: 'local',
  model: { provider: 'fake', name: 'echo' },
});
const usage = { ...NO_USAGE, turns: 1 };
const stamped = (bodies: RunEventBody[]): RunEvent[] =>
  bodies.map((body, index) => RunEventSchema.parse({ ...body, seq: index + 1, at }));

describe('the record of a run', () => {
  it('walks the states, and a usage event does not end a wait', () => {
    const events = stamped([
      started(1),
      { type: 'input.required', request: 'r1', kind: 'review' },
      { type: 'usage', ...usage },
      { type: 'message', text: 'hi' },
      { type: 'run.expired', limit: 'turns', usage },
    ]);
    const states = events.map((_, i) => events.slice(0, i + 1).reduce(nextStatus, 'queued'));
    expect(states).toEqual(['running', 'waiting', 'waiting', 'running', 'expired']);
    expect(recordOf(events.slice(0, 3))).toMatchObject({ status: 'waiting', usage });
    expect(recordOf(events)).toMatchObject({ status: 'expired', limit: 'turns', endedAt: at });
    expect(recordOf(events.slice(1))).toBeUndefined();
  });
});

describe('the memory store', () => {
  it('lists the newest first with a cursor, by agent', async () => {
    const store = createMemoryRunStore();
    for (const body of [started(1), started(2, 'x/y'), started(3)])
      for (const event of stamped([body])) await store.append((body as { run: string }).run, event);
    const page = await store.list({ agent: 'probe/ask', limit: 1 });
    expect(page.runs.map(({ run }) => run)).toEqual(['run_000000000003']);
    const next = await store.list({ agent: 'probe/ask', cursor: page.nextCursor, limit: 1 });
    expect(next).toEqual({ runs: [expect.objectContaining({ run: 'run_000000000001' })] });
    expect(next.runs[0]).not.toHaveProperty('events');
    expect(await store.read('run_x')).toBeUndefined();
    const bad = store.list({ cursor: '?', limit: 1 });
    await expect(bad).rejects.toMatchObject({ reason: 'cursor-invalid', code: 'VALIDATION_ERROR' });
  });
});
