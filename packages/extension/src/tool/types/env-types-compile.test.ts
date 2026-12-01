import { existsSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { json, tempDir } from '../../test-support/packages.js';
import { envTypes } from './env-types.js';
import { type Agentage } from './uses-check.js';

const KIT = resolve(import.meta.dirname, '../../..');

const OWN = {
  id: 'tasks',
  parts: { api: true },
  settings: {
    level: { type: 'integer', default: 1 },
    'shared.nick': { type: 'string', default: 'x' },
  },
  secrets: ['api-key'],
  databases: { state: {} },
  uses: { settings: ['memory.url'], secrets: ['memory.token'], databases: ['memory.notes:write'] },
} as Agentage;

const MEMORY = {
  id: 'memory',
  parts: { api: true },
  settings: { url: { type: 'string', default: 'http://m', share: 'read' } },
} as Agentage;

// Each @ts-expect-error that does not fail is itself an error: the reads below are checked both ways.
const USE = `import type { CliContext, PartContext } from '@agentage/extension';
declare const ctx: PartContext;
declare const cli: CliContext;
const level: number = ctx.settings.level;
const own: number = ctx.setting('tasks.level');
const nick: string = ctx.setting('shared.nick');
const url: string = cli.setting('memory.url');
const token: string = ctx.secret('memory.token');
const write: 'write' = ctx.db('memory.notes').mode;
const state: 'own' = cli.db('state').mode;
// @ts-expect-error a used key the manifest does not list
ctx.setting('memory.depth');
// @ts-expect-error a database the manifest does not list
ctx.db('memory.cache');
// @ts-expect-error a shared key is not an own bare key
ctx.settings['shared.nick'];
export { level, own, nick, url, token, write, state };
`;

const program = async (envDts: string) => {
  const dir = await tempDir('agentage-types-compile-');
  await mkdir(join(dir, 'node_modules/@agentage'), { recursive: true });
  await symlink(KIT, join(dir, 'node_modules/@agentage/extension'), 'dir');
  await writeFile(join(dir, 'package.json'), json({ name: 'tasks', type: 'module' }));
  await mkdir(join(dir, 'src'));
  await writeFile(join(dir, 'src/agentage-env.d.ts'), envDts);
  await writeFile(join(dir, 'src/use.ts'), USE);
  const files = ['src/agentage-env.d.ts', 'src/use.ts'].map((f) => join(dir, f));
  return ts.createProgram(files, {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    types: [],
  });
};

const errors = (p: ts.Program) =>
  ts.getPreEmitDiagnostics(p).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));

describe('the generated d.ts against the built kit', () => {
  it('types each accessor from the manifests', async () => {
    if (!existsSync(join(KIT, 'dist/index.d.ts'))) throw new Error('npm run build first');
    expect(errors(await program(envTypes(OWN, new Map([['memory', MEMORY]]))))).toEqual([]);
  }, 60_000);

  it('without it every key compiles, so each @ts-expect-error is unused', async () => {
    const found = errors(await program('export {};\n'));
    expect(found.filter((e) => e.includes("Unused '@ts-expect-error'"))).toHaveLength(3);
  }, 60_000);
});
