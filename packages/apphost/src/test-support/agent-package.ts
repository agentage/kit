import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ALL_PARTS_MANIFEST,
  allPartsPackage,
} from '../../../extension/src/test-support/hosted-fixture.js';
import { hostSdk, type LoadSdk } from '../agent/copilot-sdk.js';
import { missingSdk } from './copilot-run.js';
import { type Harness, startHarness, tempConfigDir } from './daemon-harness.js';

export interface Sse {
  id: number;
  event: string;
  data: Record<string, unknown>;
}

export const agentText = (name: string, more = '', prompt = 'Say it back.') =>
  `---\nname: ${name}\ntitle: T\ndescription: D\ntools: [echo]\nlimits: { turns: 2 }\n${more}---\n${prompt}\n`;

// One package with an MCP tool all_echo, which takes one string, and the agent all/ask.
export const agentPackage = async (): Promise<string> => {
  const { settings } = ALL_PARTS_MANIFEST.agentage;
  const agentage = { id: 'all', parts: { mcp: true, agents: true }, settings };
  const dir = await allPartsPackage({ ...ALL_PARTS_MANIFEST, agentage });
  await mkdir(join(dir, 'src/agents'), { recursive: true });
  await writeAgent(dir, 'ask', agentText('ask'));
  return dir;
};

export const writeAgent = (dir: string, name: string, text: string) =>
  writeFile(join(dir, `src/agents/${name}.agent.md`), text);

export const eventsOf = (text: string): Sse[] =>
  text
    .split('\n\n')
    .filter((frame) => frame.startsWith('id: '))
    .map((frame) => {
      const [id = '', event = '', data = ''] = frame.split('\n');
      return { id: Number(id.slice(4)), event: event.slice(7), data: JSON.parse(data.slice(6)) };
    });

// The machine may have the SDK, so a test names the one it wants.
export const startAgentDaemon = async (sdk?: LoadSdk) => {
  const dir = await agentPackage();
  const configDir = await tempConfigDir();
  const loadSdk = sdk ?? hostSdk(configDir, missingSdk);
  const harness: Harness = await startHarness({ configDir, loadSdk });
  const added = await harness.call('POST', '/host/extensions', { source: dir });
  if (added.status !== 201) throw new Error(JSON.stringify(added.body));
  const send = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${harness.daemon.port}${path}`, {
      ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
      headers: { 'content-type': 'application/json', ...headers },
    });
  const stream = async (question = 'ping') =>
    eventsOf(await (await send(RUNS, { input: { question }, stream: true })).text());
  return { ...harness, dir, send, stream };
};

export const RUNS = '/agent/all/ask/runs';
export type AgentDaemon = Awaited<ReturnType<typeof startAgentDaemon>>;
