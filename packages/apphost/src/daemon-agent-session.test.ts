import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type AgentDaemon,
  agentText,
  eventsOf,
  RUNS,
  startAgentDaemon,
  writeAgent,
} from './test-support/agent-package.js';
import { type SdkSeen, talkingSdk } from './test-support/copilot-run.js';
import { type Harness, startHarness } from './test-support/daemon-harness.js';

let d: AgentDaemon;
let again: Harness | undefined;
const seen: SdkSeen = {};
beforeEach(async () => {
  vi.stubEnv('AGENTAGE_AGENT_ENGINE', '');
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  d = await startAgentDaemon(talkingSdk(seen));
  await writeAgent(d.dir, 'other', agentText('other'));
});
afterEach(async () => {
  await d.daemon.stop();
  await again?.daemon.stop();
  again = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ask = async (question: string, session?: string, path = RUNS, port = d.daemon.port) => {
  const body = JSON.stringify({ input: { question }, session, stream: true });
  const headers = { 'content-type': 'application/json' };
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body, headers });
  return eventsOf(await res.text());
};
const turn = (at: number, question: string) => [
  { type: 'user.message', data: { content: question } },
  { type: 'assistant.message', data: { messageId: `history-${at}`, content: 'pong' } },
];

it('a run gets the earlier turns of its session, and only those', async () => {
  await ask('one', 's1');
  expect(seen.imported).toBeUndefined();
  const events = await ask('two', 's1');
  expect(seen.imported).toEqual(turn(1, 'one'));
  // The imported answer is no message of this run.
  expect(events.filter(({ event }) => event === 'message')).toHaveLength(1);
  expect(events.at(-1)?.data).toMatchObject({ output: 'pong' });
  await ask('three', 's1');
  expect(seen.imported).toEqual([...turn(1, 'one'), ...turn(2, 'two')]);
  for (const [session, path] of [
    ['s2', RUNS],
    [undefined, RUNS],
    ['s1', '/agent/all/other/runs'],
  ]) {
    expect((await ask('else', session, path)).at(-1)?.event).toBe('run.completed');
    expect(seen.imported).toBeUndefined();
  }
});

it('the turn is on disk for this user only, not in the rows, and outlives a restart', async () => {
  const run = String((await ask('one', 's1'))[0]?.data['run']);
  const file = join(d.configDir, 'runs', run, 'turn.json');
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ session: 's1', question: 'one' });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await (await d.send('/agent/_runs')).text()).not.toContain('s1');
  await d.daemon.stop();
  again = await startHarness({ configDir: d.configDir, loadSdk: talkingSdk(seen) });
  await ask('two', 's1', RUNS, again.daemon.port);
  expect(seen.imported).toEqual(turn(1, 'one'));
});

it('a run of another provider gets none: its text was not for this one', async () => {
  await ask('one', 's1');
  await d.daemon.stop();
  const local = { ENGINE: 'local', BASE_URL: 'http://127.0.0.1:1/v1', MODEL: 'm' };
  for (const [name, value] of Object.entries(local)) vi.stubEnv(`AGENTAGE_AGENT_${name}`, value);
  again = await startHarness({ configDir: d.configDir, loadSdk: talkingSdk(seen) });
  expect((await ask('two', 's1', RUNS, again.daemon.port)).at(-1)?.event).toBe('run.completed');
  expect(seen.imported).toBeUndefined();
});
