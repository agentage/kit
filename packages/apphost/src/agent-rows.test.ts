import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findAgent, readManifest } from '@agentage/extension/internal';
import { agentRowsOf, withAgents } from './agent-rows.js';
import { type Entry } from './supervisor.js';

const agent = (name: string, prompt: string, tools = '[search]') =>
  `---\nname: ${name}\ntitle: Ask\ndescription: Asks\ntools: ${tools}\n---\n${prompt}\n`;

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agent-rows-'));
  await mkdir(join(dir, 'src/agents'), { recursive: true });
  await manifest({ api: true, agents: true });
  await write('ask', agent('ask', 'Secret prompt.'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const manifest = (parts: Record<string, boolean>) =>
  writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: '@me/notes',
      version: '1.0.0',
      engines: { agentage: '^0.30' },
      agentage: { id: 'notes', parts },
    })
  );

const write = (name: string, text: string) =>
  writeFile(join(dir, `src/agents/${name}.agent.md`), text);

const entry = (enabled = true): Entry => ({
  id: 'notes',
  install: { id: 'notes', source: dir, enabled },
  state: 'running',
  version: '1.0.0',
  dir,
});

describe('agentRowsOf: the agents of an installed or linked package', () => {
  it('lists what a list shows, never the prompt', async () => {
    const rows = await agentRowsOf(entry());
    expect(rows).toEqual([
      {
        id: 'notes/ask',
        name: 'ask',
        title: 'Ask',
        description: 'Asks',
        tools: ['notes_search'],
        model: 'balanced',
        writes: false,
        cloud: false,
        surface: { cli: true, panel: false, tool: false },
        hash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as string,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain('Secret prompt');
  });

  it('leaves out a half-saved file and a name that is not the file name', async () => {
    await write('half', '---\nname: ha');
    await write('copy', agent('ask', 'A copy.'));
    expect((await agentRowsOf(entry())).map((row) => row.id)).toEqual(['notes/ask']);
    const pkg = await readManifest(dir);
    expect((await findAgent(dir, pkg, 'ask'))?.agent?.name).toBe('ask');
    expect((await findAgent(dir, pkg, 'half'))?.error).toContain('needs front matter');
    expect((await findAgent(dir, pkg, 'copy'))?.error).toBe('name ask is not the file name copy');
    expect(await findAgent(dir, pkg, 'none')).toBeUndefined();
  });

  it('writes is true with a write scope', async () => {
    const scoped = agent('ask', 'P.').replace(
      'tools:',
      'writes: { folders: [a/], max: 1 }\ntools:'
    );
    await write('ask', scoped);
    expect((await agentRowsOf(entry()))[0]?.writes).toBe(true);
  });

  it('passes cloud: true into the row', async () => {
    await write('ask', agent('ask', 'P.').replace('tools:', 'cloud: true\ntools:'));
    expect((await agentRowsOf(entry()))[0]?.cloud).toBe(true);
  });

  it('is empty with the key off, a disabled row, no folder or a broken manifest', async () => {
    expect(await agentRowsOf(entry(false))).toEqual([]);
    expect(await agentRowsOf({ ...entry(), dir: undefined })).toEqual([]);
    await manifest({ api: true });
    expect(await agentRowsOf(entry())).toEqual([]);
    await writeFile(join(dir, 'package.json'), '{');
    expect(await agentRowsOf(entry())).toEqual([]);
    await manifest({ api: true, agents: true });
    await rm(join(dir, 'src/agents'), { recursive: true });
    await writeFile(join(dir, 'src/agents'), 'not a folder');
    expect(await agentRowsOf(entry())).toEqual([]);
  });

  it('an entry with no agents has no key', () => {
    const row = { id: 'notes' } as Parameters<typeof withAgents>[0];
    expect(withAgents(row, [])).toBe(row);
  });
});
