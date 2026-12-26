import { messageOf } from '../log/log.js';
import {
  type EngineEvent,
  type FinalBody,
  isEngineEvent,
  type RunEvent,
  type RunEventBody,
  RunEventSchema,
  type Usage,
  UsageSchema,
} from './run-event.schema.js';
import { NO_USAGE, type UsageEvent, usageOf } from './run-record.js';
import { RunnerError } from './runner-error.js';
import {
  type AgentEngine,
  type RunHandle,
  type RunResult,
  type RunSpec,
  type RunStatus,
  type RunStore,
} from './runner.types.js';

export interface LiveRunDeps {
  engine: AgentEngine;
  store: RunStore;
  now: () => number;
  where: 'local' | 'cloud';
}

type Listener = (event: RunEvent) => void;

const finalOf = ({ status, output, error, message = '', ...rest }: RunResult): FinalBody => {
  const usage = UsageSchema.parse(rest.usage);
  if (status === 'completed') return { type: 'run.completed', output: output ?? null, usage };
  if (status === 'cancelled') return { type: 'run.cancelled', usage };
  const text = status === 'failed' ? message : message || `an engine ended with ${status}`;
  return { type: 'run.failed', error: error ?? 'engine', message: text, usage };
};

const resultOf = ({ type, ...rest }: FinalBody): RunResult => ({
  status: type.slice('run.'.length) as RunStatus,
  ...rest,
});

export class LiveRun {
  readonly handle: RunHandle;
  readonly #events: RunEvent[] = [];
  readonly #listeners = new Set<Listener>();
  readonly #requests = new Set<string>();
  readonly #settle: (result: RunResult) => void;
  #seq = 0;
  #ended = false;
  #usage: Usage = NO_USAGE;
  #tail: Promise<void> = Promise.resolve();
  #timer?: NodeJS.Timeout;
  #engine?: Promise<RunHandle>;

  constructor(
    readonly run: string,
    private readonly spec: RunSpec,
    private readonly deps: LiveRunDeps
  ) {
    const { promise, resolve } = Promise.withResolvers<RunResult>();
    this.#settle = resolve;
    this.handle = {
      done: promise,
      answer: (request, value) => this.#answer(request, value),
      cancel: async (reason) => {
        this.#end({ type: 'run.cancelled', ...(reason && { reason }), usage: this.#usage });
        await promise;
      },
    };
  }

  // Resolves when the store has run.started, so a read that follows finds the run.
  async start(): Promise<void> {
    const { agent, model, limits } = this.spec;
    this.#push({
      type: 'run.started',
      run: this.run,
      agent: `${agent.extension.id}/${agent.name}`,
      version: agent.extension.version,
      hash: agent.hash,
      where: this.deps.where,
      model: { provider: model.provider, name: model.name },
    });
    const stored = this.#tail;
    this.#timer = setTimeout(() => this.#expire('seconds'), limits.seconds * 1000);
    await stored;
    void this.#drive();
  }

  subscribe(listener: Listener, after: number): () => void {
    this.#events.filter(({ seq }) => seq > after).forEach(listener);
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  async #drive(): Promise<void> {
    if (this.#ended) return;
    try {
      // Set before the engine runs, so a limit that its first event breaks can cancel it.
      this.#engine = Promise.resolve().then(() =>
        this.deps.engine.start(this.spec, (event) => this.#emit(event))
      );
      this.#end(finalOf(await (await this.#engine).done));
    } catch (err) {
      this.#fail('engine', err);
    }
  }

  #emit(body: EngineEvent): void {
    if (this.#ended) return;
    if (!isEngineEvent(body)) return this.#fail('engine', `an engine cannot emit ${body.type}`);
    try {
      // The turn over the limit is stopped at its start, so no event counts it.
      const { turns } = this.spec.limits;
      const over = body.type === 'usage' && typeof body.turns === 'number' && body.turns > turns;
      const event = this.#push(over ? { ...body, turns } : body);
      if (event.type === 'input.required') this.#requests.add(event.request);
      if (event.type === 'usage') this.#count(event, over);
    } catch (err) {
      this.#fail('engine', err);
    }
  }

  // The parsed event: it has no keys that are not in the contract.
  #count(event: UsageEvent, over: boolean): void {
    this.#usage = usageOf(event);
    if (over) this.#expire('turns');
    else if (this.#usage.credits > this.spec.limits.credits) this.#expire('credits');
  }

  #expire(limit: 'turns' | 'seconds' | 'credits'): void {
    this.#end({ type: 'run.expired', limit, usage: this.#usage });
  }

  #fail(error: 'engine' | 'internal', err: unknown): void {
    this.#end({ type: 'run.failed', error, message: messageOf(err), usage: this.#usage });
  }

  #end(final: FinalBody): void {
    if (this.#ended) return;
    this.#ended = true;
    clearTimeout(this.#timer);
    // Not awaited: an engine that does not stop cannot hold the end of the run.
    void this.#engine?.then((engine) => engine.cancel()).catch(() => undefined);
    this.#pushFinal(final);
  }

  #pushFinal(final: FinalBody): void {
    try {
      this.#push(final);
      void this.#tail.then(() => this.#settle(resultOf(final)));
    } catch (err) {
      // The engine gave a result that is not in the contract; the last usage event was checked.
      const message = messageOf(err);
      this.#pushFinal({ type: 'run.failed', error: 'engine', message, usage: this.#usage });
    }
  }

  // seq in the order of the calls, the store in the order of seq, listeners after the store.
  #push(body: RunEventBody): RunEvent {
    const at = new Date(this.deps.now()).toISOString();
    const event = RunEventSchema.parse({ ...body, seq: this.#seq + 1, at });
    this.#seq = event.seq;
    this.#tail = this.#tail
      .then(() => this.deps.store.append(this.run, event))
      .catch((err: unknown) => this.#fail('internal', err))
      .then(() => this.#publish(event));
    return event;
  }

  #publish(event: RunEvent): void {
    this.#events.push(event);
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        this.#listeners.delete(listener);
      }
    }
  }

  async #answer(request: string, value: string): Promise<void> {
    if (this.#ended || !this.#requests.delete(request))
      throw new RunnerError('request-unknown', `the run does not wait for ${request}`);
    await (await this.#engine)?.answer(request, value);
  }
}
