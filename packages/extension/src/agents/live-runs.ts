import { createRunner, type RunnerDeps } from './runner.js';
import { RunnerError } from './runner-error.js';
import { type AgentRunner, type RunSpec } from './runner.types.js';

// The runs that start or have not ended, each on a runner with its own engine and store.
export const liveRuns = () => {
  const starting = new Set<Promise<unknown>>();
  const live = new Map<string, AgentRunner>();

  const track = <T>(run: Promise<T>): Promise<T> => {
    starting.add(run);
    return run.finally(() => starting.delete(run));
  };

  const begin = async (id: string, spec: RunSpec, deps: RunnerDeps): Promise<void> => {
    const runner = createRunner(deps);
    // Before the start: a client can find the run in the store before the start resolves.
    live.set(id, runner);
    try {
      const { handle } = await runner.start(spec, id);
      void handle.done.finally(() => live.delete(id));
    } catch (err) {
      live.delete(id);
      throw err;
    }
  };

  const handle = (run: string) => live.get(run)?.handle(run);
  const subscribe: AgentRunner['subscribe'] = async (run, listener, after) => {
    const runner = live.get(run);
    if (!runner) throw new RunnerError('run-unknown', `no live run ${run}`);
    return runner.subscribe(run, listener, after);
  };

  const cancelAll = () =>
    Promise.all([...live.keys()].map((run) => handle(run)?.cancel('the process stopped')));

  // Each run ends before this resolves, with its final event in the store.
  const stop = async (): Promise<void> => {
    await cancelAll();
    await Promise.allSettled(starting);
    await cancelAll();
  };
  return { track, begin, stop, count: () => live.size, runner: { handle, subscribe } };
};
