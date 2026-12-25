import { createMemoryRunStore, createRunner } from '@agentage/extension/agents';
import { expect, it, vi } from 'vitest';
import {
  accountChanged,
  copilotSpec,
  NO_ACCOUNT,
  type SdkSeen,
  talkingSdk,
} from '../test-support/copilot-run.js';
import { createCopilotEngine } from './copilot-engine.js';
import { type CopilotEvent } from './copilot-sdk.types.js';

const TURN: CopilotEvent = { type: 'assistant.turn_start', timestamp: '', data: {} };
const OTHER = { ...NO_ACCOUNT, data: { errorType: 'authentication', message: 'refused' } };

type Failed = (CopilotEvent[] | Error)[];

const engineOf = (failed: Failed, retryMs = 0) => {
  const seen: SdkSeen = {};
  const warn = vi.fn();
  const load = talkingSdk(seen, {}, failed);
  return { seen, warn, engine: createCopilotEngine({ load, retryMs, log: { warn } }) };
};

const runOf = async (failed: Failed, over = {}) => {
  const { seen, warn, engine } = engineOf(failed);
  const types: string[] = [];
  const runner = createRunner({ engine, store: createMemoryRunStore() });
  const { run, handle } = await runner.start(copilotSpec(over));
  const result = await handle.done;
  await runner.subscribe(run, ({ type }) => types.push(type));
  return { seen, warn, types, result };
};

it.each([
  ['no account', [NO_ACCOUNT]],
  ['a changed account', accountChanged()],
])('a first start with %s and a second that works give one completed run', async (_name, first) => {
  const { seen, warn, types, result } = await runOf([first]);
  expect(result).toMatchObject({ status: 'completed', output: 'pong' });
  expect(seen.clients).toBe(2);
  expect(types.filter((type) => type.startsWith('run.'))).toEqual(['run.started', 'run.completed']);
  expect(warn.mock.calls).toEqual([
    ['the account lookup failed once; trying again', { agent: 'ask' }],
  ]);
});

it('two starts with no account give one failed run with the full message', async () => {
  const { seen, types, result } = await runOf([[NO_ACCOUNT], [NO_ACCOUNT]]);
  expect(result).toMatchObject({ status: 'failed', error: 'model' });
  expect(result.message).toMatch(
    /not signed in\. \(authentication, no_account\) Check the sign-in/
  );
  expect(seen.clients).toBe(2);
  expect(types.filter((type) => type.startsWith('run.'))).toEqual(['run.started', 'run.failed']);
});

it.each([
  ['another error', [OTHER], {}],
  ['no account after a turn', [TURN, NO_ACCOUNT], {}],
  ['another change of the account', accountChanged('prepared=true, selected=true'), {}],
  ['another error of the session start', new Error('Request session.create failed'), {}],
  [
    'a model with no sign-in',
    [NO_ACCOUNT],
    { model: { provider: 'local', name: 'm', baseUrl: 'http://127.0.0.1:1' } },
  ],
])('is not started again: %s', async (_name, events, over) => {
  const { seen, warn, result } = await runOf([events], over);
  expect(result.status).toBe('failed');
  expect(warn).not.toHaveBeenCalled();
  expect(seen.clients).toBe(1);
});

it('a cancel during the wait starts no second child', async () => {
  const { seen, engine } = engineOf([[NO_ACCOUNT]], 60_000);
  const run = await engine.start(copilotSpec(), () => undefined);
  await vi.waitFor(() => expect(seen.stopped).toBe(1));
  await run.cancel();
  await run.stopped;
  expect((await run.done).status).toBe('cancelled');
  expect(seen.clients).toBe(1);
});
