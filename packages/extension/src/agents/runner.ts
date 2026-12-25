import { randomBytes } from 'node:crypto';
import { checkSpec } from './check-spec.js';
import { LiveRun, type LiveRunDeps } from './live-run.js';
import { RunnerError } from './runner-error.js';
import { type AgentRunner } from './runner.types.js';

export interface RunnerDeps extends Pick<LiveRunDeps, 'engine' | 'store'> {
  now?: () => number;
  id?: () => string;
  where?: LiveRunDeps['where'];
}

export const newRunId = (): string => `run_${randomBytes(6).toString('hex')}`;

export const createRunner = (deps: RunnerDeps): AgentRunner => {
  const { engine, store, now = Date.now, id = newRunId, where = 'local' } = deps;
  const live = new Map<string, LiveRun>();

  const start: AgentRunner['start'] = async (spec, given) => {
    checkSpec(spec);
    const run = new LiveRun(given ?? id(), spec, { engine, store, now, where });
    live.set(run.run, run);
    void run.handle.done.then(() => live.delete(run.run));
    try {
      await run.start();
    } catch (err) {
      live.delete(run.run);
      throw err;
    }
    return { run: run.run, handle: run.handle };
  };

  const subscribe: AgentRunner['subscribe'] = async (run, listener, after = 0) => {
    const found = live.get(run);
    if (found) return { live: true, close: found.subscribe(listener, after) };
    const record = await store.read(run);
    if (!record) throw new RunnerError('run-unknown', `no run ${run}`);
    record.events.filter(({ seq }) => seq > after).forEach(listener);
    return { live: false, close: () => undefined };
  };

  return { start, subscribe, handle: (run) => live.get(run)?.handle };
};
