import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAgentFile } from './agent-file.js';
import { engineFromEnv } from './engine-from-env.js';
import { createFakeEngine } from './fake-engine.js';
import { createMemoryRunStore } from './memory-run-store.js';
import { type EngineEvent, type RunEvent, RunEventSchema } from './run-event.schema.js';
import { NO_USAGE } from './run-record.js';
import { createRunner, newRunId } from './runner.js';
import { type AgentEngine, type RunResult, type RunSpec } from './runner.types.js';

const FILE = '---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [echo]\n---\nEcho.\n';
const agent = { ...parseAgentFile(FILE), extension: { id: 'probe', version: '1.0.0' } };
const limits = { turns: 3, seconds: 60, credits: 2 };
const spec = (over: Partial<RunSpec> = {}): RunSpec => ({
  agent,
  input: { msg: 'hi' },
  tools: { kind: 'mcp', url: 'http://127.0.0.1/mcp', allow: ['probe_echo'] },
  model: { provider: 'fake', name: 'echo', apiKey: 'sk-secret' },
  limits,
  workDir: '/work',
  ...over,
});
const callTool = vi.fn(async (_name: string, args: unknown) => (args as { msg: string }).msg);

type Script = (emit: (event: EngineEvent) => void) => Promise<RunResult> | RunResult;
const cancelled = vi.fn(async () => undefined);
const answer = vi.fn(async () => undefined);
const scripted = (script: Script): AgentEngine => ({
  start: async (_spec, emit) => ({ answer, cancel: cancelled, done: (async () => script(emit))() }),
});
const forever = new Promise<RunResult>(() => undefined);

const run = async (engine: AgentEngine, over?: Partial<RunSpec>) => {
  const store = createMemoryRunStore();
  const runner = createRunner({ engine, store });
  const started = await runner.start(spec(over));
  const events: RunEvent[] = [];
  await runner.subscribe(started.run, (event) => events.push(event));
  const read = () => store.read(started.run);
  return { ...started, runner, events, read };
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('a run on the fake engine', () => {
  it('echo: one tool call, a message, one final event, and no key in the record', async () => {
    const { run: id, handle, events, read, runner } = await run(createFakeEngine({ callTool }));
    const usage = { ...NO_USAGE, turns: 1, toolCalls: 1 };
    expect(await handle.done).toEqual({ status: 'completed', output: 'hi', usage });
    expect(id).toMatch(/^run_[0-9a-f]{12}$/);
    expect(callTool).toHaveBeenCalledWith('probe_echo', { msg: 'hi' });
    expect(events.map(({ type }) => type)).toEqual([
      'run.started',
      'usage',
      'tool.started',
      'tool.completed',
      'message',
      'run.completed',
    ]);
    expect(events.map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(events.map((event) => RunEventSchema.parse(JSON.parse(JSON.stringify(event))))).toEqual(
      events
    );
    const record = await read();
    expect(record).toMatchObject({ agent: 'probe/ask', status: 'completed', output: 'hi', events });
    expect(JSON.stringify(record)).not.toContain('sk-secret');
    const late: number[] = [];
    const { live } = await runner.subscribe(id, ({ seq }) => late.push(seq), 4);
    expect([live, late, runner.handle(id)]).toEqual([false, [5, 6], undefined]);
    await expect(runner.subscribe('run_x', vi.fn())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a tool that throws fails the run, and one turn fits a limit of one', async () => {
    const engine = createFakeEngine({ callTool: () => Promise.reject(new Error('no')) });
    const { handle } = await run(engine, { limits: { ...limits, turns: 1 } });
    const usage = { turns: 1, toolErrors: 1 };
    expect(await handle.done).toMatchObject({ status: 'failed', error: 'tool', usage });
  });

  it('echo: arguments that cannot be made fail the run', async () => {
    const argsOf = () => {
      throw new Error('no args');
    };
    const { handle } = await run(createFakeEngine({ callTool, argsOf }));
    expect(await handle.done).toMatchObject({ error: 'engine', message: 'no args' });
  });

  it.each([
    ['turns', { ...limits }, 3],
    ['seconds', { ...limits, turns: 50, seconds: 1 }, 9],
  ])('loop: expires on %s', async (limit, over, turns) => {
    vi.useFakeTimers();
    const engine = createFakeEngine({ callTool, mode: 'loop', everyMs: 110 });
    const { handle, events, read } = await run(engine, { limits: over });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await handle.done).toMatchObject({ status: 'expired', limit, usage: { turns } });
    expect(events.filter(({ type }) => type.startsWith('run.'))).toHaveLength(2);
    expect(await read()).toMatchObject({ status: 'expired', limit });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the env names the engine', () => {
    expect(engineFromEnv({}, { callTool })).toBeUndefined();
    expect(engineFromEnv({ AGENTAGE_AGENT_ENGINE: 'fake-loop' }, { callTool })).toBeDefined();
    expect(() => engineFromEnv({ AGENTAGE_AGENT_ENGINE: 'x' }, { callTool })).toThrow('no engine');
  });
});

describe('the runner', () => {
  it('expires on credits and cancels the engine, also from its first event', async () => {
    const engine = scripted((emit) => {
      emit({ type: 'usage', ...NO_USAGE, credits: 2.5 });
      emit({ type: 'message', text: 'late' });
      return forever;
    });
    const { handle, events } = await run(engine);
    expect(await handle.done).toMatchObject({ status: 'expired', limit: 'credits' });
    expect(events.at(-1)?.type).toBe('run.expired');
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalled());
  });

  it('waits for input, takes one answer, and cancel ends it', async () => {
    const engine = scripted((emit) => {
      emit({ type: 'input.required', request: 'r1', kind: 'question' });
      return forever;
    });
    const { handle, read, events } = await run(engine);
    await vi.waitFor(async () => expect((await read())?.status).toBe('waiting'));
    await handle.answer('r1', 'yes');
    expect(answer).toHaveBeenCalledWith('r1', 'yes');
    await expect(handle.answer('r1', 'yes')).rejects.toMatchObject({ code: 'CONFLICT' });
    await Promise.all([handle.cancel(), handle.cancel()]);
    expect(await handle.done).toMatchObject({ status: 'cancelled' });
    expect(events.filter(({ type }) => type === 'run.cancelled')).toHaveLength(1);
  });

  it.each<[string, Script]>([
    ['rejects', () => Promise.reject(new Error('gone'))],
    ['emits a final event', (emit) => (emit({ type: 'run.expired' } as never), forever)],
    ['emits a bad event', (emit) => (emit({ type: 'message' } as never), forever)],
    ['gives no usage', () => ({ status: 'cancelled' }) as RunResult],
    ['gives a bad result', () => ({ status: 'completed', usage: { ...NO_USAGE, turns: -1 } })],
  ])('an engine that %s fails the run', async (_name, script) => {
    const { handle, events } = await run(scripted(script));
    expect(await handle.done).toMatchObject({ status: 'failed', error: 'engine' });
    expect(events.map(({ type }) => type)).toEqual(['run.started', 'run.failed']);
  });

  it('an engine that ends with a status of the runner gives a message', async () => {
    const engine = scripted(() => ({ status: 'expired', limit: 'turns', usage: NO_USAGE }));
    const { handle } = await run(engine);
    const message = 'an engine ended with expired';
    expect(await handle.done).toMatchObject({ status: 'failed', error: 'engine', message });
  });

  it('a failed result with no message keeps an empty one', async () => {
    const engine = scripted(() => ({ status: 'failed', error: 'model', usage: NO_USAGE }));
    const { handle, read } = await run(engine);
    const failed = { status: 'failed', error: 'model', message: '' };
    expect(await handle.done).toMatchObject(failed);
    expect(await read()).toMatchObject(failed);
  });

  it('does each turn of the limit and stops at the start of the next one', async () => {
    const engine = scripted((emit) => {
      for (const turns of [1, 2, 3]) emit({ type: 'usage', ...NO_USAGE, turns, tokensIn: turns });
      emit({ type: 'message', text: 'third' });
      emit({ type: 'usage', ...NO_USAGE, turns: 4, tokensIn: 9 });
      return forever;
    });
    const { handle, events, read } = await run(engine);
    const usage = { ...NO_USAGE, turns: 3, tokensIn: 9 };
    expect(await handle.done).toEqual({ status: 'expired', limit: 'turns', usage });
    expect(events.slice(-3).map(({ type }) => type)).toEqual(['message', 'usage', 'run.expired']);
    expect(events.at(-2)).toMatchObject({ type: 'usage', turns: 3, tokensIn: 9 });
    expect((await read())?.usage).toEqual(usage);
  });

  it('a turn count that is not a number fails the run as engine, it does not expire', async () => {
    const usage = { type: 'usage', ...NO_USAGE, turns: '4' } as unknown as EngineEvent;
    const engine = scripted((emit) => (emit(usage), forever));
    const { handle } = await run(engine);
    expect(await handle.done).toMatchObject({ status: 'failed', error: 'engine' });
  });

  it('keeps only the usage keys of the contract in the result of an engine', async () => {
    const usage = { ...NO_USAGE, extra: 1 };
    const { handle } = await run(scripted(() => ({ status: 'completed', output: 'x', usage })));
    expect((await handle.done).usage).toEqual(NO_USAGE);
  });

  it('keeps only the usage keys of the contract in the result', async () => {
    const engine = scripted((emit) => {
      emit({ type: 'usage', ...NO_USAGE, credits: 3, extra: 1 } as EngineEvent);
      return forever;
    });
    const { handle } = await run(engine);
    expect((await handle.done).usage).toEqual({ ...NO_USAGE, credits: 3 });
  });

  it('keeps no handle of a run that did not start', async () => {
    const id = 'run_0123456789ab';
    const store = createMemoryRunStore();
    const runner = createRunner({ engine: scripted(() => forever), store, id: () => id });
    const model = { provider: 'none' as never, name: 'x' };
    await expect(runner.start(spec({ model }))).rejects.toThrow();
    expect(runner.handle(id)).toBeUndefined();
  });

  it('takes the id of the host', async () => {
    const store = createMemoryRunStore();
    const { start } = createRunner({ engine: createFakeEngine({ callTool }), store });
    const id = newRunId();
    expect((await start(spec(), id)).run).toBe(id);
    expect((await store.read(id))?.run).toBe(id);
  });

  it('a store that fails ends the run as internal', async () => {
    const append = () => Promise.reject(new Error('disk'));
    const store = { ...createMemoryRunStore(), append };
    const { handle } = await createRunner({ engine: scripted(() => forever), store }).start(spec());
    expect(await handle.done).toMatchObject({ status: 'failed', error: 'internal' });
  });

  it.each<[string, Partial<RunSpec>]>([
    ['tools-map', { agent: { ...agent, tools: { probe: ['echo'] } } }],
    ['writes-refused', { agent: { ...agent, writes: { folders: ['a/'], max: 1, deletes: 0 } } }],
    ['tools-mismatch', { tools: { kind: 'mcp', url: 'x', allow: ['probe_echo', 'probe_rm'] } }],
    ['tools-mismatch', { tools: { kind: 'handlers', tools: [] } }],
    ['limits-over-max', { limits: { ...limits, turns: 51 } }],
    ['spec-invalid', { limits: { ...limits, credits: NaN } }],
    ['spec-invalid', { workDir: '' }],
  ])('refuses before the start: %s', async (reason, over) => {
    await expect(
      run(
        scripted(() => forever),
        over
      )
    ).rejects.toMatchObject({ reason });
  });
});
