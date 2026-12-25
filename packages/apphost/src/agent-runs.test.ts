import { rm } from 'node:fs/promises';
import { afterEach, expect, it } from 'vitest';
import { createAgentRuns } from './agent-runs.js';
import { type Entries } from './entries.js';
import { stoppingOf } from './stopping.js';
import { agentPackage, agentText, writeAgent } from './test-support/agent-package.js';
import { tempConfigDir } from './test-support/daemon-harness.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it('keeps no note of a run that did not start', async () => {
  const dir = await agentPackage();
  const configDir = await tempConfigDir();
  dirs.push(dir, configDir);
  const writes = 'writes: { folders: [a/], max: 1, deletes: 0 }\n';
  await writeAgent(dir, 'ask', agentText('ask', writes));
  const entries = new Map([['all', { id: 'all', dir, install: {} }]]) as unknown as Entries;
  const log = { warn: () => undefined } as never;
  const stopping = stoppingOf(new AbortController().signal);
  const deps = { configDir, origin: () => 'http://127.0.0.1:1', log, stopping };
  const notes = new Map();
  const env = { AGENTAGE_AGENT_ENGINE: 'fake' };
  const runs = createAgentRuns({
    deps,
    entries,
    hostToken: 't',
    env,
    notes,
  });
  const body = { input: { question: 'ping' }, trigger: 'manual' as const, stream: false };
  await expect(
    runs.start({ ref: { id: 'all', name: 'ask' }, body, caller: undefined })
  ).rejects.toMatchObject({
    reason: 'writes-refused',
  });
  expect(notes.size).toBe(0);
});
