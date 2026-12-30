import { fail } from '../envelope/envelope.js';
import { refusedStart } from './agent-refusal.js';
import { type StartAsk, type StartedRun } from './agent-routes.types.js';
import { noteOf } from './agent-run-rows.js';
import { type AgentRuns, type AgentRunsDeps } from './agent-runs.types.js';
import { liveRuns } from './live-runs.js';
import { recentKeys } from './recent-keys.js';
import { newRunId } from './runner.js';

const nameOf = ({ ref }: Pick<StartAsk<unknown>, 'ref'>): string => `${ref.id}/${ref.name}`;

// All that the host is asked for before a run has an id.
const prepare = async <Caller>(
  deps: AgentRunsDeps<Caller>,
  ask: StartAsk<Caller>,
  signal: AbortSignal
) => {
  const { body, caller } = ask;
  const { input, session = null } = body;
  const agent = await deps.agentOf(ask.ref, caller);
  const { engine, model } = await deps.engineOf(agent, caller);
  const tools = await deps.toolsOf(agent, caller, signal);
  const past = deps.historyOf?.(caller);
  const of = { session, agent: nameOf(ask), provider: model.provider };
  const history = (await past?.turnsOf(of)) ?? [];
  const own = { agent, input, ...(session && { session }), tools, model, history };
  return { engine, past, own, agent, session };
};

// Turns the start of a request into a run that goes on by itself, with its record in the store.
export const createAgentRuns = <Caller>(deps: AgentRunsDeps<Caller>): AgentRuns<Caller> => {
  const { where, log, maxLive = Infinity, maxLiveOfCaller = Infinity } = deps;
  const live = liveRuns();
  const once = recentKeys<Omit<StartedRun, 'status'>>();
  const preparing = new Set<AbortController>();
  // The live runs of each key scope; a scope with none left is not in it.
  const liveOfScope = new Map<string, number>();
  let stopped = false;

  const assertOpen = (scope: string): void => {
    deps.assertOpen?.();
    if (stopped) throw fail('UNAVAILABLE', 'the service stops', { retryAfter: 5 });
    if (live.count() >= maxLive) {
      const message = 'too many runs are live: try again';
      throw refusedStart({ status: 429, code: 'TOO_MANY_RUNS', message, retryAfter: 10 });
    }
    if ((liveOfScope.get(scope) ?? 0) >= maxLiveOfCaller) {
      const message = 'too many runs of this caller are live: try again';
      throw refusedStart({ status: 429, code: 'TOO_MANY_RUNS', message, retryAfter: 10 });
    }
  };

  // Once for each counted start: its run has ended, or `live.begin` rejected.
  const release = (scope: string): void => {
    const left = (liveOfScope.get(scope) ?? 0) - 1;
    if (left > 0) liveOfScope.set(scope, left);
    else liveOfScope.delete(scope);
  };

  const prepared = (ask: StartAsk<Caller>, ended: AbortController) => {
    preparing.add(ended);
    return prepare(deps, ask, ended.signal).finally(() => preparing.delete(ended));
  };

  const begin = async (ask: StartAsk<Caller>) => {
    const { body, caller } = ask;
    const ended = new AbortController();
    const { engine, past, own, agent, session } = await prepared(ask, ended);
    const scope = deps.keyScopeOf(caller);
    assertOpen(scope);
    const id = newRunId();
    const { store, notes } = deps.runsOf(caller);
    const most = deps.maxSeconds?.(agent, caller) ?? Infinity;
    const limits = { ...agent.limits, seconds: Math.min(agent.limits.seconds, most) };
    const spec = { ...own, limits, workDir: deps.workDirOf(id) };
    // Before the start: the store writes the note with the first event.
    notes.set(id, noteOf(body));
    // Still the step of `assertOpen`, with no await since: this scope takes its place here.
    liveOfScope.set(scope, (liveOfScope.get(scope) ?? 0) + 1);
    await live.begin(id, spec, { engine, store, where }).catch((err) => {
      notes.delete(id);
      release(scope);
      throw err;
    });
    // No handle: the run has ended already.
    void Promise.resolve(live.runner.handle(id)?.done).then(() => {
      release(scope);
      ended.abort();
    });
    await past
      ?.keep(id, body)
      .catch((err: Error) => log.warn('a turn was not kept', { reason: err.message }));
    return { id, agent: nameOf(ask), version: agent.extension.version, session };
  };

  const start: AgentRuns<Caller>['start'] = async (ask) => {
    const { key, caller } = ask;
    const make = () => live.track(begin(ask));
    const scoped = JSON.stringify([deps.keyScopeOf(caller), nameOf(ask), key]);
    const { session, ...run } = await (key ? once(scoped, make) : make());
    const record = await deps.runsOf(caller).store.read(run.id);
    return { ...run, status: record?.status ?? 'queued', session };
  };

  const stop = async (): Promise<void> => {
    stopped = true;
    preparing.forEach((start) => start.abort());
    await live.stop();
    await deps.idle?.();
  };
  return { runner: live.runner, start, stop };
};
