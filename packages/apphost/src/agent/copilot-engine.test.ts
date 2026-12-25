import { createMemoryRunStore, createRunner, type EngineEvent } from '@agentage/extension/agents';
import { afterEach, expect, it, vi } from 'vitest';
import { copilotSpec, type SdkSeen, talkingSdk } from '../test-support/copilot-run.js';
import { createCopilotEngine } from './copilot-engine.js';
import { type CopilotEvent } from './copilot-sdk.types.js';

const at = (type: string, data = {}, second = 0): CopilotEvent => ({
  ...{ type, data, timestamp: new Date(second * 1000).toISOString() },
});
// The shape of a real run: one tool call in the first turn, the answer in the second.
const RUN = [
  at('assistant.turn_start'),
  at('assistant.usage', { inputTokens: 10, outputTokens: 2 }),
  at('assistant.message', { content: '' }),
  at('tool.execution_start', { toolCallId: 't1', mcpToolName: 'demo_echo', arguments: { a: 1 } }),
  at('tool.execution_complete', { toolCallId: 't1', success: false }, 2),
  at('assistant.turn_start'),
  at('assistant.message_delta', { deltaContent: 'pi' }),
  at('assistant.usage', { inputTokens: 20, copilotUsage: { totalNanoAiu: 500_000_000 } }),
  at('assistant.message', { content: 'ping' }),
];
const never = new Promise<never>(() => undefined);

const setup = (events: CopilotEvent[], end: Promise<unknown> = Promise.resolve()) => {
  let listener = (_event: CopilotEvent): void => undefined;
  const stop = vi.fn((): Promise<unknown> => Promise.resolve());
  const forceStop = vi.fn(async () => undefined);
  const sendAndWait = vi.fn(async () => (events.forEach((event) => listener(event)), end));
  const on = (next: typeof listener) => ((listener = next), () => undefined);
  const CopilotClient = class {
    createSession = async () => ({
      ...{ on, sendAndWait },
      rpc: { history: { importConversation: async () => undefined } },
    });
    stop = stop;
    forceStop = forceStop;
  };
  const load = async () => ({ CopilotClient, RuntimeConnection: { forSpawnedStdio: () => 0 } });
  const engine = createCopilotEngine({ load, env: {} });
  const emitted: EngineEvent[] = [];
  const start = (over = {}) => engine.start(copilotSpec(over), (event) => emitted.push(event));
  return { engine, start, emitted, stop, forceStop, sendAndWait };
};

afterEach(() => void vi.useRealTimers());

it('maps the events, counts the usage, and stops the child before the result', async () => {
  const { start, emitted, stop, forceStop, sendAndWait } = setup(RUN);
  const usage = { turns: 2, toolCalls: 1, toolErrors: 1, tokensIn: 30, tokensOut: 2, credits: 0.5 };
  expect(await (await start()).done).toEqual({ status: 'completed', output: 'ping', usage });
  expect(stop).toHaveBeenCalledOnce();
  expect(forceStop).not.toHaveBeenCalled();
  expect(sendAndWait).toHaveBeenCalledWith({ prompt: 'Say ping' }, 70_000);
  expect(emitted.filter(({ type }) => type !== 'usage')).toEqual([
    { type: 'tool.started', call: 't1', tool: 'demo_echo', args: { a: 1 } },
    { type: 'tool.completed', call: 't1', ok: false, ms: 2000 },
    { type: 'message.delta', text: 'pi' },
    { type: 'message', text: 'ping' },
  ]);
  expect(emitted[0]).toMatchObject({ type: 'usage', turns: 1, tokensIn: 0 });
});

it('the runner stops the child at a limit', async () => {
  const { engine, stop } = setup(RUN, never);
  const runner = createRunner({ engine, store: createMemoryRunStore() });
  const spec = copilotSpec({ limits: { turns: 1, seconds: 60, credits: 5 } });
  const { handle } = await runner.start(spec);
  expect(await handle.done).toMatchObject({ status: 'expired', limit: 'turns' });
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it('a model error fails the run, and the key is not in the message', async () => {
  const { start, sendAndWait } = setup([at('session.error', { message: 'bad key sk-1' })]);
  const model = { provider: 'own-key', name: 'm', baseUrl: 'https://llm.test', apiKey: 'sk-1' };
  const { done } = await start({ model, input: { a: 1 } });
  expect(await done).toMatchObject({ status: 'failed', error: 'model', message: 'bad key ***' });
  expect(sendAndWait).toHaveBeenCalledWith({ prompt: '{"a":1}' }, 70_000);
});

it('an error after a text fails the run, and a clean turn after it completes the run', async () => {
  const failed = [
    at('assistant.turn_start'),
    at('assistant.message', { content: 'par' }),
    at('session.error', { message: 'cut' }),
  ];
  const { done } = await setup(failed).start();
  expect(await done).toMatchObject({ status: 'failed', error: 'model', message: 'cut' });
  const again = await setup([...failed, ...RUN]).start();
  expect(await again.done).toMatchObject({ status: 'completed', output: 'ping' });
});

it('a send that rejects fails the run with its text and stops the child', async () => {
  const { start, stop, sendAndWait } = setup([]);
  sendAndWait.mockRejectedValue(new Error('no answer in time'));
  const result = await (await start()).done;
  expect(result).toMatchObject({ status: 'failed', error: 'engine' });
  expect(result.message).toContain('no answer in time');
  expect(stop).toHaveBeenCalledOnce();
});

it('cancel stops the child one time, and kills it when it does not stop', async () => {
  vi.useFakeTimers();
  const { start, stop, forceStop } = setup([], never);
  stop.mockReturnValue(never);
  const run = await start();
  await expect(run.answer('q1', '')).rejects.toMatchObject({ reason: 'request-unknown' });
  const cancelled = Promise.all([run.cancel(), run.cancel()]);
  await vi.advanceTimersByTimeAsync(5_000);
  await cancelled;
  expect((await run.done).status).toBe('cancelled');
  expect(stop).toHaveBeenCalledOnce();
  expect(forceStop).toHaveBeenCalledOnce();
});

it('a start with no SDK package says how to install it', async () => {
  const missing = new Error("Cannot find package '@microsoft/copilot-sdk'");
  const load = () => Promise.reject(Object.assign(missing, { code: 'ERR_MODULE_NOT_FOUND' }));
  const start = createCopilotEngine({ load }).start(copilotSpec(), () => undefined);
  await expect(start).rejects.toThrow('npm install @microsoft/copilot-sdk@2.0.16');
});

it('a stop that rejects kills the child once', async () => {
  const { start, stop, forceStop } = setup(RUN);
  stop.mockRejectedValue(new Error('no stop'));
  expect(await (await start()).done).toMatchObject({ status: 'completed' });
  expect(forceStop).toHaveBeenCalledOnce();
});

it.each([
  ['EACCES', "Cannot find package '@microsoft/copilot-sdk'"],
  ['ERR_MODULE_NOT_FOUND', "Cannot find package 'koffi' imported from '@microsoft/copilot-sdk'"],
])('a load error that is not an absent SDK is thrown as it is: %s', async (code, message) => {
  const err = Object.assign(new Error(message), { code });
  const engine = createCopilotEngine({ load: () => Promise.reject(err) });
  await expect(engine.start(copilotSpec(), () => undefined)).rejects.toBe(err);
});

it('goes on without the earlier turns when the SDK refuses them, and logs no text', async () => {
  const seen: SdkSeen = { importFails: new Error('no import of secret question') };
  const warn = vi.fn();
  const engine = createCopilotEngine({ load: talkingSdk(seen), env: {}, log: { warn } });
  const history = [{ question: 'secret question', answer: 'secret answer' }];
  const { done } = await engine.start(copilotSpec({ history }), () => undefined);
  expect(await done).toMatchObject({ status: 'completed' });
  expect(warn.mock.calls).toEqual([['a run goes on without its earlier turns']]);
});
