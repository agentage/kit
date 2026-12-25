import { describe, expect, it } from 'vitest';
import { API_MANIFEST, json, tempPackage } from '../../test-support/packages.js';
import { check } from '../check.js';
import { surface } from './surface.js';

const CONTRACT = json({
  serverInfo: { name: 'agentage-probe', version: '0.1.0' },
  tools: [
    { name: 'probe_search', annotations: { readOnlyHint: true } },
    { name: 'probe_write', annotations: { readOnlyHint: false } },
    { name: 'probe_echo' },
  ],
});

const agent = (tools: string, extra = '', name = 'ask') =>
  `---\nname: ${name}\ntitle: Ask\ndescription: Asks\ntools: ${tools}\n${extra}\n---\nSearch first.\n`;

const checkOf = async (
  agents: Record<string, string>,
  contract: string | null = CONTRACT,
  { on = true, files: shipped }: { on?: boolean; files?: string[] } = {}
) => {
  const parts = { store: 'postgres', agents: on };
  const manifest = { ...API_MANIFEST, files: shipped, agentage: { id: 'probe', parts } };
  const files = Object.entries(agents).map(([name, text]) => [`src/agents/${name}`, text]);
  const dir = await tempPackage({
    'package.json': json(manifest),
    ...(contract && { 'probe.mcpc.json': contract }),
    ...(Object.fromEntries(files) as Record<string, string>),
  });
  const { conforms, problems } = await check(dir, { rules: [surface] });
  return { conforms, problems: problems.map(({ file, problem }) => `${file} ${problem}`) };
};

const ASK = 'src/agents/ask.agent.md';
const refused = (...problems: string[]) => ({ conforms: false, problems });
const noWrites = (tool: string) =>
  `${ASK} tool ${tool} has no readOnlyHint: true, and a write tool needs the key writes`;

describe('surface, the agent files', () => {
  it('passes read-only tools, and ignores other files of the folder', async () => {
    const files = { 'ask.agent.md': agent('[search]'), 'ask.eval.yaml': 'x' };
    expect(await checkOf(files)).toEqual({ conforms: true, problems: [] });
  });

  it('fails on an unknown tool name, also with no contract file', async () => {
    const files = { 'ask.agent.md': agent('[search, find]') };
    const unknown = (tool: string) => `${ASK} tool ${tool} is not in probe.mcpc.json`;
    expect(await checkOf(files)).toEqual(refused(unknown('find')));
    expect(await checkOf(files, null)).toEqual(refused(unknown('search'), unknown('find')));
  });

  it('fails on a write tool, and on a tool with no hint, without the key writes', async () => {
    const files = { 'ask.agent.md': agent('[write, echo]') };
    expect(await checkOf(files)).toEqual(refused(noWrites('write'), noWrites('echo')));
    const none = { 'ask.agent.md': agent('[write]', 'writes: none') };
    expect(await checkOf(none)).toEqual(refused(noWrites('write')));
  });

  it('takes a write tool with a write scope', async () => {
    const files = { 'ask.agent.md': agent('[write]', 'writes: { folders: [inbox/], max: 5 }') };
    expect((await checkOf(files)).conforms).toBe(true);
  });

  it('fails when the key and the files do not come together', async () => {
    expect(await checkOf({})).toEqual(
      refused('package.json parts.agents is on, but src/agents has no <name>.agent.md file')
    );
    expect(await checkOf({ 'ask.agent.md': agent('[search]') }, CONTRACT, { on: false })).toEqual(
      refused('package.json src/agents has agent files: set parts.agents to true')
    );
    expect((await checkOf({}, CONTRACT, { on: false })).conforms).toBe(true);
  });

  it.each([
    [['dist'], false],
    [['dist', 'src/app', 'src/agents/ask.eval.yaml'], false],
    [['dist', 'src/agents'], true],
    [['./src/agents/*.agent.md'], true],
    [['src/'], true],
    [['src/**/*.md'], true],
  ])('npm files %j ships the agents: %s', async (files, conforms) => {
    const found = await checkOf({ 'ask.agent.md': agent('[search]') }, CONTRACT, { files });
    expect(found.conforms).toBe(conforms);
  });

  it('fails on a map of tools', async () => {
    const found = await checkOf({ 'ask.agent.md': agent('{ probe: [write] }') });
    expect(found.problems.join()).toContain('a map of extensions is not supported');
  });

  it('fails on each limit over the host limit', async () => {
    const over = 'limits: { turns: 51, seconds: 601, credits: 101 }';
    expect(await checkOf({ 'ask.agent.md': agent('[search]', over) })).toEqual(
      refused(
        `${ASK} limits.turns 51 is over the host limit 50`,
        `${ASK} limits.seconds 601 is over the host limit 600`,
        `${ASK} limits.credits 101 is over the host limit 100`
      )
    );
    const at = 'limits: { turns: 50, seconds: 600, credits: 100 }';
    expect((await checkOf({ 'ask.agent.md': agent('[search]', at) })).conforms).toBe(true);
  });

  it('fails on a name that is not the file name or is there twice', async () => {
    const files = { 'ask.agent.md': agent('[search]'), 'find.agent.md': agent('[search]') };
    expect(await checkOf(files)).toEqual(
      refused(
        `${ASK} name ask is also in src/agents/find.agent.md`,
        'src/agents/find.agent.md name ask is not the file name find',
        `src/agents/find.agent.md name ask is also in ${ASK}`
      )
    );
  });

  it('names the file and the line of a file it cannot read', async () => {
    const found = await checkOf({ 'ask.agent.md': agent('[search') });
    expect(found.problems.join()).toContain(`${ASK} line 5 is not supported`);
  });
});
