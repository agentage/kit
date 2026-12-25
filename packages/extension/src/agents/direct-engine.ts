import { setImmediate as tick } from 'node:timers/promises';
import { messageOf } from '../log/log.js';
import { askedMessage, chatRequest, type ChatMessage, messagesOf } from './chat-request.js';
import { type CallUsage, type ChatAnswer, readAnswer, type ToolAsk } from './chat-stream.js';
import { textOf } from './fake-engine.js';
import { type EngineEvent, type Usage } from './run-event.schema.js';
import { failureOf, hookFailure, httpFailure, RunFailure } from './run-failure.js';
import { NO_USAGE } from './run-record.js';
import { RunnerError } from './runner-error.js';
import {
  type AgentEngine,
  type BoundTool,
  type RunHandle,
  type RunResult,
  type RunSpec,
} from './runner.types.js';

export interface DirectEngineOptions {
  // Stops the run when it throws; called before each model call.
  beforeCall?(call: { run?: string; model: string }): Promise<void>;
  // Called after each request, also a failed or cancelled one; no usage when the endpoint sent none.
  afterCall?(call: { run?: string; model: string; usage?: CallUsage }): Promise<void>;
  fetch?: typeof fetch;
}

const parseArgs = (args: string): unknown => {
  try {
    return JSON.parse(args || '{}');
  } catch {
    return undefined;
  }
};

const callTool = async (tool: BoundTool | undefined, args: unknown): Promise<string> => {
  if (!tool) throw new Error('there is no tool with this name');
  if (typeof args !== 'object' || args === null || Array.isArray(args))
    throw new Error('the arguments are not a JSON object');
  return textOf(await tool.call(args));
};

class DirectRun implements RunHandle {
  readonly #result = Promise.withResolvers<RunResult>();
  readonly #gone = Promise.withResolvers<void>();
  readonly done = this.#result.promise;
  readonly stopped = this.#gone.promise;
  readonly #cancelled = new AbortController();
  readonly #messages: ChatMessage[];
  #usage: Usage = NO_USAGE;

  constructor(
    private readonly options: DirectEngineOptions,
    private readonly spec: RunSpec,
    private readonly tools: BoundTool[],
    private readonly emit: (event: EngineEvent) => void
  ) {
    this.#messages = messagesOf(spec);
  }

  async cancel(): Promise<void> {
    this.#result.resolve({ status: 'cancelled', usage: this.#usage });
    this.#cancelled.abort();
  }

  async answer(request: string): Promise<void> {
    throw new RunnerError('request-unknown', `the run does not wait for ${request}`);
  }

  async drive(): Promise<void> {
    try {
      const output = await this.#loop();
      this.#result.resolve({ status: 'completed', output, usage: this.#usage });
    } catch (err) {
      const { error, message } = failureOf(err);
      this.#result.resolve({ status: 'failed', error, message, usage: this.#usage });
    }
    this.#gone.resolve();
  }

  async #loop(): Promise<string> {
    for (;;) {
      this.#count({ turns: 1 });
      // The runner cancels a turn over the limit a moment after its usage event.
      await tick();
      this.#cancelled.signal.throwIfAborted();
      const { text, asks } = await this.#call();
      if (text) this.#send({ type: 'message', text });
      if (asks.size === 0) return text;
      this.#messages.push(askedMessage(text, [...asks.values()]));
      for (const ask of asks.values()) this.#messages.push(await this.#runTool(ask));
    }
  }

  async #call(): Promise<ChatAnswer> {
    const { beforeCall, afterCall } = this.options;
    const model = this.spec.model.name;
    const answer: ChatAnswer = { text: '', asks: new Map() };
    await this.#hook(() => beforeCall?.({ model }));
    this.#cancelled.signal.throwIfAborted();
    const failure = await this.#request(answer).then(() => undefined, failureOf);
    const { usage } = answer;
    if (usage) this.#count({ tokensIn: usage.tokensIn, tokensOut: usage.tokensOut });
    const after = this.#hook(() => afterCall?.({ model, usage }));
    await (failure ? after.catch(() => undefined) : after);
    if (failure) throw failure;
    return answer;
  }

  async #request(answer: ChatAnswer): Promise<void> {
    const { signal } = this.#cancelled;
    const { url, ...init } = chatRequest(this.spec.model, this.tools, this.#messages);
    const send = this.options.fetch ?? fetch;
    const response = await send(url, { ...init, signal }).catch(() => {
      throw new RunFailure('model', 'the model endpoint did not answer');
    });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      throw httpFailure(response.status);
    }
    await readAnswer(response.body, answer, (text) => this.#send({ type: 'message.delta', text }));
  }

  async #runTool({ id: call, name: tool, args: text }: ToolAsk): Promise<ChatMessage> {
    this.#cancelled.signal.throwIfAborted();
    const args = parseArgs(text);
    const bound = this.tools.find(({ name }) => name === tool);
    const from = performance.now();
    this.#add({ toolCalls: 1 });
    this.#send({ type: 'tool.started', call, tool, args: args === undefined ? text : args });
    let ok = true;
    const content = await callTool(bound, args).catch((err: unknown) => {
      ok = false;
      return `The tool failed: ${messageOf(err)}`;
    });
    this.#add({ toolErrors: ok ? 0 : 1 });
    this.#send({ type: 'tool.completed', call, ok, ms: Math.round(performance.now() - from) });
    return { role: 'tool', tool_call_id: call, content };
  }

  #hook(call: () => Promise<void> | undefined): Promise<void> {
    const fail = (err: unknown) => Promise.reject(hookFailure(err, this.spec.model.apiKey));
    return Promise.resolve().then(call).catch(fail);
  }

  #add(more: Partial<Usage>): void {
    this.#usage = { ...this.#usage };
    for (const key of Object.keys(more) as (keyof Usage)[]) this.#usage[key] += more[key] ?? 0;
  }

  #count(more: Partial<Usage>): void {
    this.#add(more);
    this.#send({ type: 'usage', ...this.#usage });
  }

  #send(event: EngineEvent): void {
    if (!this.#cancelled.signal.aborted) this.emit(event);
  }
}

// For a model endpoint with the chat-completions wire format; it starts no process.
export const createDirectEngine = (options: DirectEngineOptions = {}): AgentEngine => ({
  start: async (spec, emit) => {
    if (!spec.model.baseUrl)
      throw new RunnerError('spec-invalid', 'the direct engine needs model.baseUrl');
    if (spec.tools.kind !== 'handlers')
      throw new RunnerError('spec-invalid', 'tools of kind mcp are not supported by this engine');
    const run = new DirectRun(options, spec, spec.tools.tools, emit);
    void run.drive();
    return run;
  },
});
