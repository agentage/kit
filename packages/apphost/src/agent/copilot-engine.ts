import {
  type AgentEngine,
  type EngineEvent,
  RunnerError,
  type RunHandle,
  type RunResult,
  type RunSpec,
} from '@agentage/extension/agents';
import { COPILOT_START, mapCopilotEvent } from './copilot-events.js';
import { copilotOptionsOf, type Env } from './copilot-options.js';
import { type CopilotClient, type CopilotSdk } from './copilot-sdk.types.js';

const PACKAGE: string = '@microsoft/copilot-sdk';
const STOP_MS = 5_000;
// The runner ends a run at its limit; the wait of the SDK must not end before it.
const MARGIN_MS = 10_000;

export interface CopilotEngineOptions {
  // Gives the SDK module; by default the package that is installed next to the app host.
  load?: () => Promise<CopilotSdk>;
  env?: Env;
}

const loadSdk = async (load: CopilotEngineOptions['load']): Promise<CopilotSdk> => {
  try {
    return await (load ? load() : (import(PACKAGE) as Promise<CopilotSdk>));
  } catch (err) {
    const { code, message = '' } = err as NodeJS.ErrnoException;
    if (code !== 'ERR_MODULE_NOT_FOUND' || !message.includes(PACKAGE)) throw err;
    throw new RunnerError('engine-unknown', `no Copilot SDK: npm install ${PACKAGE}@2.0.16`);
  }
};

const stopClient = async (client: CopilotClient): Promise<void> => {
  const { promise: late, resolve } = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => resolve(false), STOP_MS);
  const stopped = client.stop().then(() => true);
  const ended = await Promise.race([stopped, late]).catch(() => false);
  clearTimeout(timer);
  if (!ended) await client.forceStop().catch(() => undefined);
};

class CopilotRun implements RunHandle {
  readonly #result = Promise.withResolvers<RunResult>();
  readonly done = this.#result.promise;
  #state = COPILOT_START;
  #stopped?: Promise<void>;

  constructor(
    private readonly client: CopilotClient,
    private readonly spec: RunSpec,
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
    const failure = await this.#send(config).catch((err: unknown) => String(err));
    await this.#stop();
    const { output, error, usage } = this.#state;
    if (failure === undefined && (output || !error))
      return this.#result.resolve({ status: 'completed', output, usage });
    const { apiKey } = this.spec.model;
    const text = error ?? failure ?? '';
    const message = apiKey ? text.replaceAll(apiKey, '***') : text;
    this.#result.resolve({ status: 'failed', error: error ? 'model' : 'engine', message, usage });
  }

  async #send(config: object): Promise<undefined> {
    const session = await this.client.createSession(config);
    session.on((event) => {
      const [state, events] = mapCopilotEvent(this.#state, event);
      this.#state = state;
      events.forEach(this.emit);
    });
    const { input, limits } = this.spec;
    const prompt = typeof input.question === 'string' ? input.question : JSON.stringify(input);
    await session.sendAndWait({ prompt }, limits.seconds * 1000 + MARGIN_MS);
  }

  #stop(): Promise<void> {
    return (this.#stopped ??= stopClient(this.client));
  }
}

// The checks reject `start`; a failure after that is the result of the run.
export const createCopilotEngine = ({ load, env }: CopilotEngineOptions = {}): AgentEngine => ({
  start: async (spec, emit) => {
    const { client, runtime, session } = copilotOptionsOf(spec, env ?? process.env);
    const { CopilotClient, RuntimeConnection } = await loadSdk(load);
    const connection = RuntimeConnection.forSpawnedStdio(runtime);
    const run = new CopilotRun(new CopilotClient({ ...client, runtime: connection }), spec, emit);
    void run.drive(session);
    return run;
  },
});
