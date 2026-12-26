import { vi } from 'vitest';
import { parseAgentFile } from '../agents/agent-file.js';
import { createDirectEngine } from '../agents/direct-engine.js';
import { createMemoryRunStore } from '../agents/memory-run-store.js';
import { remoteToolHandlers, type RemoteToolsInput } from '../agents/remote-tools.js';
import { type RunEvent } from '../agents/run-event.schema.js';
import { createRunner } from '../agents/runner.js';
import { type ToolBinding } from '../agents/runner.types.js';

export const TOKEN = 'tok-secret';
export const LIMITS = { listMs: 2000, callMs: 2000, answerBytes: 10_000 };
const data = (chunk: object) => `data: ${JSON.stringify(chunk)}\n\n`;
export const asks = (...calls: [name: string, args: object][]) => {
  const tool_calls = calls.map(([name, args], index) => ({
    index,
    id: `c${index}`,
    function: { name, arguments: JSON.stringify(args) },
  }));
  return `${data({ choices: [{ delta: { tool_calls } }] })}data: [DONE]\n\n`;
};
export const says = (content: string) =>
  `${data({ choices: [{ delta: { content } }] })}data: [DONE]\n\n`;

// One run of the real engine over a scripted model; `names` are the tools of the agent.
export const run = async (names: string[], tools: ToolBinding, script: string[], seconds = 60) => {
  const file = `---\nname: ask\ntitle: A\ndescription: A\ntools: [${names.join()}]\n---\nBe short.\n`;
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(script.shift()));
  const store = createMemoryRunStore();
  const runner = createRunner({ engine: createDirectEngine({ fetch }), store });
  const { run: id, handle } = await runner.start({
    agent: { ...parseAgentFile(file), extension: { id: 'alpha', version: '1.0.0' } },
    input: { question: 'q' },
    tools,
    model: { provider: 'own-key', name: 'm1', baseUrl: 'http://127.0.0.1:9' },
    limits: { turns: 5, seconds, credits: 1 },
    workDir: '/work',
  });
  const events: RunEvent[] = [];
  await runner.subscribe(id, (event) => events.push(event));
  const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  return { handle, events, sent, record: () => store.read(id) };
};

export const remote = (
  over: Partial<RemoteToolsInput> & Pick<RemoteToolsInput, 'target' | 'allow'>
) =>
  remoteToolHandlers({
    token: TOKEN,
    signal: new AbortController().signal,
    limits: LIMITS,
    ...over,
  });
