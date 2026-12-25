import {
  type AgentEngine,
  type EngineEvent,
  RunnerError,
  type RunHandle,
  type RunResult,
  type RunSpec,
  type Turn,
} from '@agentage/extension/agents';
import { COPILOT_START, mapCopilotEvent } from './copilot-events.js';
import { failureText, secretsOf, thrownFailure } from './copilot-failure.js';
import { copilotOptionsOf, type Env } from './copilot-options.js';
import { loadSdk, type LoadSdk } from './copilot-sdk.js';
import { type CopilotClient, type ImportedMessage } from './copilot-sdk.types.js';
import { questionOf } from './run-history.js';

const STOP_MS = 5_000;
// The runner ends a run at its limit; the wait of the SDK must not end before it.
const MARGIN_MS = 10_000;

export interface CopilotEngineOptions {
  // Gives the SDK module; by default the package that is installed next to the app host.
  load?: LoadSdk;
  env?: Env;
}

const stopClient = async (client: CopilotClient): Promise<void> => {
  const { promise: late, resolve } = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => resolve(false), STOP_MS);
  const stopped = client.stop().then(() => true);
  const ended = await Promise.race([stopped, late]).catch(() => false);
  clearTimeout(timer);
  if (!ended) await client.forceStop().catch(() => undefined);
};

// Each text keeps its own role, so an old answer is never a part of the prompt or the instructions.
const importedOf = (history: Turn[]): ImportedMessage[] =>
  history.flatMap(({ question, answer }, at) => [
    { type: 'user.message', data: { content: question } },
    { type: 'assistant.message', data: { messageId: `history-${at + 1}`, content: answer } },
  ]);

class CopilotRun implements RunHandle {
  readonly #result = Promise.withResolvers<RunResult>();
  readonly #gone = Promise.withResolvers<void>();
  readonly done = this.#result.promise;
  readonly stopped = this.#gone.promise;
  #state = COPILOT_START;
  #stopping?: Promise<void>;

  constructor(
    private readonly client: CopilotClient,
    private readonly spec: RunSpec,
    private readonly env: Env,
    private readonly emit: (event: EngineEvent) => void
  ) {}

  async cancel(): Promise<void> {
    this.#result.resolve({ status: 'cancelled', usage: this.#state.usage });
    await this.#stop();
  }

  // Every built-in tool is off and the allow list decides each permission, so no run ever asks.
  async answer(request: string): Promise<void> {
    throw new RunnerError('request-unknown', `the run does not wait for ${request}`);
  }

  // The child is gone before the result, so the caller can remove the work folder.
  async drive(config: object): Promise<void> {
    const thrown = await this.#send(config).catch(thrownFailure);
    await this.#stop();
    const { output, error, usage } = this.#state;
    const failure = error ?? thrown;
    if (!failure) return this.#result.resolve({ status: 'completed', output, usage });
    const signIn = this.spec.model.provider === 'copilot';
    const message = failureText(failure, { signIn, secrets: secretsOf(this.spec, this.env) });
    this.#result.resolve({ status: 'failed', error: error ? 'model' : 'engine', message, usage });
  }

  async #send(config: object): Promise<undefined> {
    const { input, limits, history = [] } = this.spec;
    const session = await this.client.createSession(config);
    // Before the listener: the runtime sends an event for each imported message.
    if (history.length > 0)
      await session.rpc.history.importConversation({ events: importedOf(history) });
    session.on((event) => {
      const [state, events] = mapCopilotEvent(this.#state, event);
      this.#state = state;
      events.forEach(this.emit);
    });
    const prompt = questionOf(input);
    await session.sendAndWait({ prompt }, limits.seconds * 1000 + MARGIN_MS);
  }

  #stop(): Promise<void> {
    return (this.#stopping ??= stopClient(this.client).then(this.#gone.resolve));
  }
}

// The checks reject `start`; a failure after that is the result of the run.
export const createCopilotEngine = ({ load, env }: CopilotEngineOptions = {}): AgentEngine => ({
  start: async (spec, emit) => {
    const from = env ?? process.env;
    const { client, runtime, session } = copilotOptionsOf(spec, from);
    const { CopilotClient, RuntimeConnection } = await loadSdk(load);
    const connection = RuntimeConnection.forSpawnedStdio(runtime);
    const child = new CopilotClient({ ...client, runtime: connection });
    const run = new CopilotRun(child, spec, from, emit);
    void run.drive(session);
    return run;
  },
});
