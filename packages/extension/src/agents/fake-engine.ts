import { messageOf } from '../log/log.js';
import { allowedTools } from './check-spec.js';
import { type EngineEvent } from './run-event.schema.js';
import { NO_USAGE } from './run-record.js';
import { type AgentEngine, type RunResult, type RunSpec } from './runner.types.js';

export interface FakeEngineOptions {
  // Rejects when the tool fails, also for an MCP result with isError.
  callTool: (name: string, args: unknown) => Promise<unknown>;
  mode?: 'echo' | 'loop';
  // The arguments of the echo call; by default the input of the run.
  argsOf?: (tool: string, input: RunSpec['input']) => unknown;
  everyMs?: number;
}

type Emit = (event: EngineEvent) => void;

export const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

const callOnce = async (tool: string, args: unknown, emit: Emit, options: FakeEngineOptions) => {
  const from = performance.now();
  const completed = (ok: boolean) =>
    emit({ type: 'tool.completed', call: 'c1', ok, ms: Math.round(performance.now() - from) });
  emit({ type: 'tool.started', call: 'c1', tool, args });
  try {
    const result = await options.callTool(tool, args);
    completed(true);
    return result;
  } catch (err) {
    completed(false);
    throw err;
  }
};

const echo = async (spec: RunSpec, emit: Emit, options: FakeEngineOptions): Promise<RunResult> => {
  const [tool] = allowedTools(spec.tools);
  const usage = { ...NO_USAGE, turns: 1, toolCalls: tool ? 1 : 0 };
  const args = tool && options.argsOf ? options.argsOf(tool, spec.input) : spec.input;
  emit({ type: 'usage', ...NO_USAGE, turns: 1 });
  try {
    const output = textOf(tool ? await callOnce(tool, args, emit, options) : args);
    emit({ type: 'message', text: output });
    return { status: 'completed', output, usage };
  } catch (err) {
    const failed = { ...usage, toolErrors: 1 };
    return { status: 'failed', error: 'tool', message: messageOf(err), usage: failed };
  }
};

const crashed = (err: unknown): RunResult => ({
  status: 'failed',
  error: 'engine',
  message: messageOf(err),
  usage: NO_USAGE,
});

// No model and no network: echo calls the first allowed tool once, loop never ends by itself.
export const createFakeEngine = (options: FakeEngineOptions): AgentEngine => ({
  start: async (spec, emit) => {
    const { promise, resolve } = Promise.withResolvers<RunResult>();
    let turns = 0;
    const tick = () => emit({ type: 'usage', ...NO_USAGE, turns: ++turns });
    const timer = options.mode === 'loop' ? setInterval(tick, options.everyMs ?? 5) : undefined;
    if (!timer) void echo(spec, emit, options).then(resolve, (err) => resolve(crashed(err)));
    return {
      done: promise,
      answer: async () => undefined,
      cancel: async () => {
        clearInterval(timer);
        resolve({ status: 'cancelled', usage: { ...NO_USAGE, turns } });
      },
    };
  },
});
