import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AgentEngine,
  type EngineEvent,
  RunnerError,
  type RunHandle,
  type RunResult,
  type RunSpec,
  type Turn,
} from '@agentage/extension/agents';
import { type Log } from '@agentage/extension/internal';
import { COPILOT_START, mapCopilotEvent } from './copilot-events.js';
import {
  type CopilotFailure,
  failureText,
  isAccountMissed,
  secretsOf,
  thrownFailure,
} from './copilot-failure.js';
import { copilotOptionsOf, type Env } from './copilot-options.js';
import { loadSdk, type LoadSdk } from './copilot-sdk.js';
import {
  type CopilotClient,
  type CopilotSession,
  type ImportedMessage,
} from './copilot-sdk.types.js';
import { questionOf } from './run-history.js';

const STOP_MS = 5_000;
// The runner ends a run at its limit; the wait of the SDK must not end before it.
const MARGIN_MS = 10_000;
const RETRY_MS = 3_000;

export interface CopilotEngineOptions {
  // Gives the SDK module; by default the package that is installed next to the app host.
  load?: LoadSdk;
  env?: Env;
  // The wait before the one new start of a run whose child found no account.
  retryMs?: number;
  log?: Pick<Log, 'warn'>;
}

interface RunSetup {
  open: () => CopilotClient;
  env: Env;
  retryMs: number;
  log?: Pick<Log, 'warn'>;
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
  readonly #cancelled = new AbortController();
  #client: CopilotClient;
  #stopping?: Promise<void>;

  constructor(
    private readonly setup: RunSetup,
    private readonly spec: RunSpec,
    private readonly emit: (event: EngineEvent) => void
  ) {
    this.#client = setup.open();
  }

  async cancel(): Promise<void> {
    this.#result.resolve({ status: 'cancelled', usage: this.#state.usage });
    this.#cancelled.abort();
    await this.#stop();
    this.#gone.resolve();
  }

  // Every built-in tool is off and the allow list decides each permission, so no run ever asks.
  async answer(request: string): Promise<void> {
    throw new RunnerError('request-unknown', `the run does not wait for ${request}`);
  }

  // The child is gone before the result, so the caller can remove the work folder.
  async drive(config: object): Promise<void> {
    let failure = await this.#attempt(config);
    if (this.#canRetry(failure) && (await this.#waited()))
      failure = await this.#again(config).catch(thrownFailure);
    this.#gone.resolve();
    const { output, error, usage } = this.#state;
    if (!failure) return this.#result.resolve({ status: 'completed', output, usage });
    const secrets = secretsOf(this.spec, this.setup.env);
    const message = failureText(failure, { signIn: this.#signIn(), secrets });
    this.#result.resolve({ status: 'failed', error: error ? 'model' : 'engine', message, usage });
  }

  #signIn(): boolean {
    return this.spec.model.provider === 'copilot';
  }

  async #attempt(config: object): Promise<CopilotFailure | undefined> {
    const thrown = await this.#send(config).catch(thrownFailure);
    await this.#stop();
    return this.#state.error ?? thrown;
  }

  // With a turn, a model or a tool may have run, and a new start would run it twice.
  #canRetry(failure?: CopilotFailure): boolean {
    const early = this.#signIn() && this.#state.usage.turns === 0;
    return early && failure !== undefined && isAccountMissed(failure);
  }

  #waited(): Promise<boolean> {
    const { signal } = this.#cancelled;
    const agent = this.spec.agent.name;
    if (!signal.aborted)
      this.setup.log?.warn('the account lookup failed once; trying again', { agent });
    return sleep(this.setup.retryMs, true, { signal }).catch(() => false);
  }

  // A session keeps the account of its start, so the lookup needs a new child.
  async #again(config: object): Promise<CopilotFailure | undefined> {
    this.#state = COPILOT_START;
    this.#client = this.setup.open();
    this.#stopping = undefined;
    return this.#attempt(config);
  }

  async #send(config: object): Promise<undefined> {
    const { input, limits, history = [] } = this.spec;
    const session = await this.#client.createSession(config);
    // Before the listener: the runtime sends an event for each imported message.
    if (history.length > 0) await this.#importTurns(session, history);
    session.on((event) => {
      const [state, events] = mapCopilotEvent(this.#state, event);
      this.#state = state;
      events.forEach(this.emit);
    });
    const prompt = questionOf(input);
    await session.sendAndWait({ prompt }, limits.seconds * 1000 + MARGIN_MS);
  }

  // The SDK error is not logged: it can repeat the text of the user.
  #importTurns(session: CopilotSession, history: Turn[]): Promise<void> {
    return session.rpc.history
      .importConversation({ events: importedOf(history) })
      .catch(() => this.setup.log?.warn('a run goes on without its earlier turns'));
  }

  #stop(): Promise<void> {
    return (this.#stopping ??= stopClient(this.#client));
  }
}

// The checks reject `start`; a failure after that is the result of the run.
export const createCopilotEngine = ({
  load,
  env,
  retryMs = RETRY_MS,
  log,
}: CopilotEngineOptions = {}): AgentEngine => ({
  start: async (spec, emit) => {
    const from = env ?? process.env;
    const { client, runtime, session } = copilotOptionsOf(spec, from);
    const { CopilotClient, RuntimeConnection } = await loadSdk(load);
    const open = () =>
      new CopilotClient({ ...client, runtime: RuntimeConnection.forSpawnedStdio(runtime) });
    const run = new CopilotRun({ open, env: from, retryMs, log }, spec, emit);
    void run.drive(session);
    return run;
  },
});
