import express from 'express';
import { expect, it, vi } from 'vitest';
import { startOn } from '../testing/test-server.js';
import { parseAgentFile } from './agent-file.js';
import { createAgentRoutes } from './agent-routes.js';
import { type RunReads } from './agent-run-rows.js';
import { createAgentRuns } from './agent-runs.js';
import { type AgentRunsDeps, type RunEngine, type RunHistory } from './agent-runs.types.js';
import { createFakeEngine } from './fake-engine.js';
import { createMemoryRunStore } from './memory-run-store.js';

const FILE = '---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [echo]\n---\nEcho.\n';
const agent = { ...parseAgentFile(FILE), extension: { id: 'one', version: '1.0.0' } };
const { limits } = agent;
const log = { warn: vi.fn() };

// Each caller has its own store, and each run its own engine.
const service = (over: Partial<AgentRunsDeps<string>> = {}, mode?: 'loop') => {
  const newReads = (): RunReads => ({ store: createMemoryRunStore(), notes: new Map() });
  const reads = { ann: newReads(), bob: newReads() };
  const runsOf = (caller: string) => reads[caller as keyof typeof reads];
  const started = vi.fn();
  const engineOf = vi.fn<AgentRunsDeps<string>['engineOf']>((_agent, caller) => {
    const fake = createFakeEngine({ callTool: async () => `pong ${caller}`, mode });
    const start: typeof fake.start = (spec, emit) => (started(spec), fake.start(spec, emit));
    return { engine: { start }, model: { provider: 'fake', name: 'echo' } };
  });
  const runs = createAgentRuns<string>({
    agentOf: async () => agent,
    engineOf,
    toolsOf: () => ({ kind: 'handlers', tools: [{ name: 'one_echo', call: async () => 'pong' }] }),
    workDirOf: (run) => `/work/${run}`,
    runsOf,
    keyScopeOf: (caller) => caller,
    log,
    ...over,
  });
  const ask = (caller: string, key?: string, session?: string) => {
    const body = {
      input: { question: 'ping' },
      session,
      stream: false,
      trigger: 'manual' as const,
    };
    return runs.start({ ref: { id: 'one', name: 'ask' }, body, caller, key });
  };
  // The spec that the engine of a new run gets, after the end of the run.
  const specOf = async (caller: string, session?: string) => {
    await runs.runner.handle((await ask(caller, undefined, session)).id)?.done;
    return started.mock.lastCall?.[0];
  };
  return { ...runs, ask, specOf, engineOf, runsOf };
};

it('completes a run, with its record and its note in the store of its caller', async () => {
  const { ask, runner, runsOf } = service();
  const { id, ...run } = await ask('ann');
  expect(run).toMatchObject({ agent: 'one/ask', version: '1.0.0', session: null });
  await runner.handle(id)?.done;
  const { store, notes } = runsOf('ann');
  expect(await store.read(id)).toMatchObject({ status: 'completed', output: 'pong ann' });
  expect(notes.get(id)).toEqual({ trigger: 'manual', title: 'ping' });
  expect(await runsOf('bob').store.read(id)).toBeUndefined();
});

it('a key gives one run for each caller, and each run asks for its engine once', async () => {
  const { ask, engineOf } = service();
  const [one, same, other] = await Promise.all([ask('ann', 'k'), ask('ann', 'k'), ask('bob', 'k')]);
  expect([same.id, (await ask('ann', 'k')).id]).toEqual([one.id, one.id]);
  expect(other.id).not.toBe(one.id);
  expect(engineOf.mock.calls.map(([, caller]) => caller)).toEqual(['ann', 'bob']);
});

it('a ceiling only lowers the seconds; with no time left no run starts', async () => {
  const secondsAt = async (max?: number) =>
    (await service({ maxSeconds: () => max }).specOf('ann')).limits;
  expect(await secondsAt(5)).toEqual({ ...limits, seconds: 5 });
  expect([await secondsAt(), await secondsAt(99_999)]).toEqual([limits, limits]);
  const { ask, runsOf } = service({ maxSeconds: () => 0 });
  await expect(ask('ann')).rejects.toMatchObject({ reason: 'spec-invalid' });
  expect(runsOf('ann').notes.size).toBe(0);
});

it('gives a run the turns of its session and caller; a turn not kept is no error', async () => {
  const history = [{ question: 'one', answer: 'two' }];
  const historyOf = (caller: string): RunHistory => ({
    turnsOf: async ({ session }) => (caller === 'ann' && session === 's1' ? history : []),
    keep: () => Promise.reject(new Error('full')),
  });
  const { specOf } = service({ historyOf });
  expect(await specOf('ann', 's1')).toMatchObject({ session: 's1', history });
  expect(await specOf('bob', 's1')).toMatchObject({ session: 's1', history: [] });
  expect(log.warn).toHaveBeenCalledWith('a turn was not kept', { reason: 'full' });
});

it('stop cancels the live runs and lets no new one start', async () => {
  const { ask, runner, runsOf, stop } = service({}, 'loop');
  const { id } = await ask('ann');
  expect(runner.handle(id)).toBeDefined();
  await stop();
  expect(await runsOf('ann').store.read(id)).toMatchObject({ status: 'cancelled' });
  await expect(ask('ann')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
});

it('over maxLiveOfCaller a second live run of one caller is a 429; another caller and a later run go on', async () => {
  const { ask, runner, runsOf, stop } = service({ maxLiveOfCaller: 1 }, 'loop');
  const { id } = await ask('ann');
  await expect(ask('ann')).rejects.toMatchObject({ status: 429, code: 'TOO_MANY_RUNS' });
  expect(runsOf('ann').notes.size).toBe(1);
  const other = await ask('bob');
  expect(other.id).not.toBe(id);
  await runner.handle(id)?.cancel();
  const again = await ask('ann');
  expect(again.id).not.toBe(id);
  expect(runner.handle(again.id)).toBeDefined();
  await stop();
});

it('a start that fails gives the place of its caller back', async () => {
  const echo = () => createFakeEngine({ callTool: async () => 'pong' });
  const noEngine = { start: () => Promise.reject(new Error('no engine')) };
  // The first engine has no model name, so no run starts; the second fails in its `start`.
  let engines = 0;
  const engineOf = (): RunEngine => {
    engines += 1;
    return {
      engine: engines === 2 ? noEngine : echo(),
      model: { provider: 'fake', name: engines === 1 ? '' : 'echo' },
    };
  };
  const { ask, runner, runsOf } = service({ maxLiveOfCaller: 1, engineOf });
  await expect(ask('ann')).rejects.toMatchObject({ reason: 'spec-invalid' });
  expect(runsOf('ann').notes.size).toBe(0);
  const { id } = await ask('ann');
  // The run of the engine that failed ends at once; a new start goes on after it.
  await vi.waitFor(async () => {
    const { id: next } = await ask('ann');
    await runner.handle(next)?.done;
    expect(await runsOf('ann').store.read(next)).toMatchObject({ status: 'completed' });
  });
  const failed = await runsOf('ann').store.read(id);
  expect(failed).toMatchObject({ status: 'failed', message: 'no engine' });
});

it('with no maxLiveOfCaller two runs of one caller can be live', async () => {
  const { ask, runner, stop } = service({}, 'loop');
  const one = await ask('ann');
  const two = await ask('ann');
  expect(two.id).not.toBe(one.id);
  expect(runner.handle(one.id)).toBeDefined();
  expect(runner.handle(two.id)).toBeDefined();
  await stop();
});

it('gives the tools of a run a signal that aborts when the run ends, or a stop meets its start', async () => {
  const signals: AbortSignal[] = [];
  const toolsOf: AgentRunsDeps<string>['toolsOf'] = (_agent, caller, signal) => {
    signals.push(signal);
    if (caller === 'ann')
      return { kind: 'handlers', tools: [{ name: 'one_echo', call: async () => 1 }] };
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new Error('stopped')))
    );
  };
  const { ask, runner, stop } = service({ toolsOf }, 'loop');
  const { id } = await ask('ann');
  expect(signals[0]?.aborted).toBe(false);
  await runner.handle(id)?.cancel();
  await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  const waiting = expect(ask('bob')).rejects.toThrow('stopped');
  await vi.waitFor(() => expect(signals).toHaveLength(2));
  await stop();
  await waiting;
});

it('the routes stream a new run, and an ended one from the store of its caller', async () => {
  const routes = createAgentRoutes<string>({
    ...service(),
    agents: { rows: async () => [], find: async () => agent },
    engine: async () => ({ provider: 'fake', ready: true }),
    callerOf: () => 'ann',
  });
  const { url, close } = await startOn(express().use(routes));
  const at = `${url}/agent/one/ask/runs`;
  const headers = { 'content-type': 'application/json' };
  const body = JSON.stringify({ input: { question: 'ping' }, stream: true });
  const text = await (await fetch(at, { method: 'POST', headers, body })).text();
  expect(text).toContain('event: run.completed');
  const id = /"run":"(\w+)"/.exec(text)?.[1];
  expect(await (await fetch(`${at}/${id}/events`)).text()).toBe(text);
  await close();
});
