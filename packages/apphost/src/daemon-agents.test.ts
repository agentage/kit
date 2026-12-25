import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  hostedPackage,
  NO_STORE_MANIFEST,
} from '../../extension/src/test-support/hosted-fixture.js';
import { startHarness, writeSecrets, type Harness } from './test-support/daemon-harness.js';

let h: Harness | undefined;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await h?.daemon.stop();
  h = undefined;
  vi.restoreAllMocks();
});

const { agentage } = NO_STORE_MANIFEST;
const MANIFEST = {
  ...NO_STORE_MANIFEST,
  agentage: { ...agentage, parts: { ...agentage.parts, agents: true } },
};

const agent = (prompt: string) =>
  `---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [search]\n---\n${prompt}\n`;

it('a linked package lists its agent; an edit of the prompt is in the next document, same daemon', async () => {
  const dir = await hostedPackage(MANIFEST);
  const file = join(dir, 'src/agents/ask.agent.md');
  await mkdir(join(dir, 'src/agents'), { recursive: true });
  await writeFile(file, agent('Secret prompt.'));
  h = await startHarness();
  await writeSecrets(h.configDir);
  expect((await h.call('POST', '/host/extensions', { source: dir })).status).toBe(201);
  const read = async () => (await h!.call('GET', '/.well-known/agentage-host.json')).body;
  const before = await read();
  expect(before).toMatchObject({ extensions: [{ id: 'hosted', agents: [{ id: 'hosted/ask' }] }] });
  expect(JSON.stringify(before)).not.toContain('Secret prompt');
  await writeFile(file, agent('Another prompt.'));
  const after = await read();
  expect(after).toMatchObject({ extensions: [{ agents: [{ id: 'hosted/ask' }] }] });
  expect(after).not.toEqual(before);
});
