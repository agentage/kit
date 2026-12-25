import { createMemoryRunStore, createRunner } from '@agentage/extension/agents';
import { expect, it, vi } from 'vitest';
import { copilotSpec, NO_ACCOUNT, type SdkSeen, talkingSdk } from '../test-support/copilot-run.js';
import { createCopilotEngine } from './copilot-engine.js';
import { type CopilotEvent } from './copilot-sdk.types.js';

const TURN: CopilotEvent = { type: 'assistant.turn_start', timestamp: '', data: {} };
const OTHER = { ...NO_ACCOUNT, data: { errorType: 'authentication', message: 'refused' } };

const engineOf = (failed: CopilotEvent[][], retryMs = 0) => {
  const seen: SdkSeen = {};
  return { seen, engine: createCopilotEngine({ load: talkingSdk(seen, {}, failed), retryMs }) };
};

const runOf = async (failed: CopilotEvent[][], over = {}) => {
  const { seen, engine } = engineOf(failed);
  const types: string[] = [];
  const runner = createRunner({ engine, store: createMemoryRunStore() });
  const { run, handle } = await runner.start(copilotSpec(over));
  const result = await handle.done;
  await runner.subscribe(run, ({ type }) => types.push(type));
  return { seen, types, result };
};

it('a first start with no account and a second that works give one completed run', async () => {
  const { seen, types, result } = await runOf([[NO_ACCOUNT]]);
  expect(result).toMatchObject({ status: 'completed', output: 'pong' });
  expect(seen.clients).toBe(2);
  expect(types.filter((type) => type.startsWith('run.'))).toEqual(['run.started', 'run.completed']);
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
  [
    'a model with no sign-in',
    [NO_ACCOUNT],
    { model: { provider: 'local', name: 'm', baseUrl: 'http://127.0.0.1:1' } },
  ],
])('is not started again: %s', async (_name, events, over) => {
  const { seen, result } = await runOf([events], over);
  expect(result.status).toBe('failed');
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
