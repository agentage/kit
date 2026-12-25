import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { COPILOT_MODELS } from './agent/copilot-options.js';
import { type LoadSdk } from './agent/copilot-sdk.js';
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
const said: string[] = [];
beforeEach(() => {
  said.length = 0;
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => said.push(String(text)) > 0);
});
afterEach(async () => {
  await d.daemon.stop();
  await again?.daemon.stop();
  again = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const daemonWith = async (env: Record<string, string>, sdk?: LoadSdk) => {
  for (const [name, value] of Object.entries({ ENGINE: '', ...env }))
    vi.stubEnv(`AGENTAGE_AGENT_${name}`, value);
  return (d = await startAgentDaemon(sdk));
};
const engineOf = async () => {
  const { meta } = (await (await d.send('/agent/all')).json()) as { meta: object };
  return meta;
};
const workDirs = () => readdir(join(d.configDir, 'agents/work'));
const OWN = { ENGINE: 'own-key', BASE_URL: 'https://llm.test/v1', API_KEY: 'sk-1', MODEL: 'm1' };
const LOCAL = { ENGINE: 'local', BASE_URL: 'http://127.0.0.1:1/v1', MODEL: 'm2' };

it.each([
  ['copilot', {}, COPILOT_MODELS['strong']],
  ['own-key', OWN, 'm1'],
  ['local', LOCAL, 'm2'],
])('%s: the start names the provider and the model', async (provider, env, name) => {
  const seen: SdkSeen = {};
  const { dir, stream, configDir } = await daemonWith(env, talkingSdk(seen));
  await writeAgent(dir, 'ask', agentText('ask', 'model: strong\n'));
  expect(await engineOf()).toEqual({ engine: { provider, ready: true } });
  const events = await stream();
  const { run, ...start } = events[0]?.data ?? {};
  expect(start).toMatchObject({ where: 'local', model: { provider, name } });
  expect(events.at(-1)).toMatchObject({ event: 'run.completed', data: { output: 'pong' } });
  expect(seen.session?.model).toBe(name);
  expect(seen.runtime?.baseDirectory).toBe(join(configDir, 'agents/work', String(run)));
  await vi.waitFor(async () => expect(await workDirs()).toEqual([]));
  const record = await readFile(join(configDir, 'runs', String(run), 'events.jsonl'), 'utf8');
  expect(record + said.join('')).not.toMatch(/sk-1|llm\.test/);
});

it('a bad setting is a 503 that names the variable', async () => {
  const { send } = await daemonWith({ ...OWN, API_KEY: '' }, talkingSdk({}));
  const problem = 'AGENTAGE_AGENT_API_KEY is not set';
  const res = await send(RUNS, { input: { question: 'ping' } });
  expect([res.status, await res.json()]).toMatchObject([
    503,
    { error: { code: 'ENGINE_UNAVAILABLE', message: problem } },
  ]);
  expect(await engineOf()).toEqual({ engine: { provider: 'own-key', ready: false, problem } });
});

it('a stop of the daemon waits for the engine, then the folder is gone', async () => {
  const { promise: stopped, resolve } = Promise.withResolvers<void>();
  const turn = new Promise<void>(() => undefined);
  const seen: SdkSeen = {};
  const { send, daemon } = await daemonWith({}, talkingSdk(seen, { turn, stopped }));
  await send(RUNS, { input: { question: 'ping' } });
  await vi.waitFor(() => expect(seen.session).toBeDefined());
  const over = vi.fn();
  const stop = daemon.stop().then(over);
  await new Promise((later) => setTimeout(later, 50));
  expect([over.mock.calls.length, (await workDirs()).length]).toEqual([0, 1]);
  resolve();
  await stop;
  expect(await workDirs()).toEqual([]);
});

it('a restart keeps the runs and removes the work folders of a crash', async () => {
  const { send, daemon, configDir } = await daemonWith({ ENGINE: 'fake' });
  const asked = { input: { question: 'ping' }, stream: true, trigger: 'api' };
  const run = String(eventsOf(await (await send(RUNS, asked)).text())[0]?.data['run']);
  await daemon.stop();
  const left = join(configDir, 'agents/work/run_000000000000');
  await mkdir(left, { recursive: true });
  again = await startHarness({ configDir });
  expect(existsSync(left)).toBe(false);
  expect((await again.call('GET', '/agent/_runs')).body).toMatchObject({
    data: [{ id: run, status: 'completed', title: 'ping', trigger: 'api' }],
  });
  const { body } = await again.call('GET', `${RUNS}/${run}`);
  expect(body).toMatchObject({
    data: { title: 'ping', output: expect.stringContaining('pong ping') },
  });
});
