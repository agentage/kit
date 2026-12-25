import { expect, it, vi } from 'vitest';
import { parseAgentFile } from './agent-file.js';
import { createDirectEngine, type DirectEngineOptions } from './direct-engine.js';
import { createMemoryRunStore } from './memory-run-store.js';
import { type RunEvent } from './run-event.schema.js';
import { createRunner } from './runner.js';
import { type RunSpec } from './runner.types.js';

const KEY = 'sk-secret';
const FILE = '---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [echo]\n---\nBe short.\n';
const echo = vi.fn(async (args: unknown): Promise<unknown> => args);
const spec: RunSpec = {
  agent: { ...parseAgentFile(FILE), extension: { id: 'probe', version: '1.0.0' } },
  input: { question: 'now?' },
  tools: { kind: 'handlers', tools: [{ name: 'probe_echo', call: echo }] },
  model: { provider: 'own-key', name: 'm1', baseUrl: 'http://127.0.0.1:9/v1/', apiKey: KEY },
  limits: { turns: 3, seconds: 60, credits: 2 },
  workDir: '/work',
};

const data = (chunk: object) => `data: ${JSON.stringify(chunk)}\r\n\r\n`;
const say = (content: string) => data({ choices: [{ delta: { content } }] });
const part = (index: number, id: string | undefined, args: string) => {
  const call = { index, id, function: { name: id && 'probe_echo', arguments: args } };
  return data({ choices: [{ delta: { tool_calls: [call] } }] });
};
const cached = { prompt_tokens_details: { cached_tokens: 3 } };
const usage = { prompt_tokens: 5, completion_tokens: 2, ...cached };
const END = `${data({ choices: [], usage })}data: [DONE]`;
const HOLD = ': hold\n';

// Cuts each answer into 7 bytes, so lines and characters break between two chunks.
const streamOf = (text: string, signal: AbortSignal) =>
  new ReadableStream<Uint8Array>({
    start: (to) => {
      const bytes = new TextEncoder().encode(text);
      for (let at = 0; at < bytes.length; at += 7) to.enqueue(bytes.slice(at, at + 7));
      if (!text.endsWith(HOLD)) return to.close();
      signal.addEventListener('abort', () => to.error(signal.reason));
    },
  });

const run = async (
  answers: Array<string | number>,
  { beforeCall, afterCall, ...over }: Partial<RunSpec> & DirectEngineOptions = {}
) => {
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const next = answers.shift() ?? 500;
    if (typeof next === 'number') return new Response(`private ${KEY}`, { status: next });
    return new Response(streamOf(next, init!.signal!));
  });
  const engine = createDirectEngine({ beforeCall, afterCall, fetch });
  const runner = createRunner({ engine, store: createMemoryRunStore() });
  const { run: id, handle } = await runner.start({ ...spec, ...over });
  const events: RunEvent[] = [];
  await runner.subscribe(id, (event) => events.push(event));
  const sent = (at: number) => JSON.parse(String(fetch.mock.calls[at]?.[1]?.body));
  return { handle, events, fetch, sent };
};

it('sends the history and gives an answer, its deltas and its usage', async () => {
  const afterCall = vi.fn(async () => undefined);
  const over = { history: [{ question: 'q1', answer: 'a1' }], afterCall };
  const { handle, events, fetch, sent } = await run([say('Hé') + say('llo') + END], over);
  const usage = { turns: 1, toolCalls: 0, toolErrors: 0, tokensIn: 5, tokensOut: 2, credits: 0 };
  expect(await handle.done).toEqual({ status: 'completed', output: 'Héllo', usage });
  const types = ['run.started', 'usage', 'message.delta', 'message.delta', 'usage', 'message'];
  expect(events.map(({ type }) => type)).toEqual([...types, 'run.completed']);
  expect(fetch.mock.calls[0]?.[0]).toBe('http://127.0.0.1:9/v1/chat/completions');
  expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: `Bearer ${KEY}` });
  const texts = sent(0).messages.map((one: object) => Object.values(one).join());
  expect(texts).toEqual(['system,Be short.', 'user,q1', 'assistant,a1', 'user,now?']);
  const call = { model: 'm1', usage: { tokensIn: 5, tokensOut: 2, cachedIn: 3 } };
  expect(afterCall.mock.calls).toEqual([[call]]);
  expect(JSON.stringify(events)).not.toContain(KEY);
});

it('runs each tool of a turn; a throw and bad arguments go back to the model', async () => {
  echo.mockResolvedValueOnce('one').mockRejectedValueOnce(new Error('no'));
  const first = part(0, 'a', '{"x"') + part(0, undefined, ':1}');
  const { handle, sent } = await run([
    first + part(1, 'b', '') + part(2, 'c', '{x') + END,
    say('ok') + END,
  ]);
  const usage = { turns: 2, toolCalls: 3, toolErrors: 2, tokensIn: 10 };
  expect(await handle.done).toMatchObject({ status: 'completed', output: 'ok', usage });
  expect(echo.mock.calls).toEqual([[{ x: 1 }], [{}]]);
  const failed = 'The tool failed: ';
  expect(sent(1).messages.slice(3)).toEqual([
    { role: 'tool', tool_call_id: 'a', content: 'one' },
    { role: 'tool', tool_call_id: 'b', content: `${failed}no` },
    { role: 'tool', tool_call_id: 'c', content: `${failed}the arguments are not a JSON object` },
  ]);
});

it('sends no request for the turn over the limit', async () => {
  const limits = { ...spec.limits, turns: 1 };
  const { handle, fetch } = await run([part(0, 'a', '{}') + END], { limits });
  expect(await handle.done).toMatchObject({ status: 'expired', limit: 'turns' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('cancel closes the open stream, and no later call is made', async () => {
  const afterCall = vi.fn(async () => undefined);
  const { handle, events, fetch } = await run([part(0, 'a', '{}') + say('par') + HOLD], {
    afterCall,
  });
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('message.delta'));
  echo.mockClear();
  await handle.cancel();
  expect(await handle.done).toMatchObject({ status: 'cancelled', usage: { turns: 1 } });
  await vi.waitFor(() => expect(afterCall).toHaveBeenCalledWith({ model: 'm1' }));
  expect([fetch.mock.calls.length, echo.mock.calls.length]).toEqual([1, 0]);
});

it.each<[string | number, string, string]>([
  [401, 'model', 'the model endpoint refused the key (HTTP 401)'],
  [429, 'limit', 'the model endpoint is at its limit (HTTP 429)'],
  [500, 'model', 'the model endpoint answered with an error (HTTP 500)'],
  [say('private'), 'model', 'the stream of the model endpoint broke'],
  ['data: {private\n', 'model', 'the stream of the model endpoint broke'],
])('fails with fixed words: %s', async (answer, error, message) => {
  const { handle } = await run([answer]);
  expect(await handle.done).toMatchObject({ status: 'failed', error, message });
});

it.each([
  ['limit', 'limit'],
  ['X1', 'engine'],
])('beforeCall stops the run: %s', async (code, error) => {
  const beforeCall = () => Promise.reject(Object.assign(new Error(`no ${KEY}`), { code }));
  const { handle, fetch } = await run([], { beforeCall });
  expect(await handle.done).toMatchObject({ status: 'failed', error, message: 'no ***' });
  expect(fetch).not.toHaveBeenCalled();
});

it('refuses tools of kind mcp', async () => {
  const { handle } = await run([], { tools: { kind: 'mcp', url: 'x', allow: ['probe_echo'] } });
  const message = 'tools of kind mcp are not supported by this engine';
  expect(await handle.done).toMatchObject({ error: 'engine', message });
});
