import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { resolveShared } from '../shared/resolve-shared.js';
import { type Agentage } from '../shared/declared.js';
import { API_MANIFEST, json, tempDir, tempPackage } from '../test-support/packages.js';
import { checkCli } from './check-cli.js';
import { runCommand } from './run-command.js';

const CLI = `export const create = (ctx) => ({
  show: async () => {
    ctx.out.json({
      settings: ctx.settings,
      nick: ctx.setting('shared.nick'),
      url: ctx.setting('memory.url'),
      token: ctx.secret('memory.token'),
      key: ctx.secrets.apiKey,
    });
  },
  count: async () => {
    const db = ctx.db('state');
    await db.run('insert into hits default values');
    ctx.out.json(await db.get('select count(*) as n from hits'));
  },
  peek: async () => ctx.out.json(await ctx.db('memory.notes').all('select * from notes')),
  secret: () => ctx.secrets.apiKey,
});
`;

const AGENTAGE = {
  id: 'tasks',
  parts: { api: true, cli: true },
  commands: ['show', 'count', 'peek', 'secret'].map((name) => ({ name, summary: name })),
  settings: {
    level: { type: 'integer', default: 1 },
    'shared.nick': { type: 'string', default: 'friend' },
  },
  secrets: ['api-key'],
  databases: { state: {} },
  uses: { settings: ['memory.url'], secrets: ['memory.token'], databases: ['memory.notes'] },
} as Agentage;

const MEMORY = {
  id: 'memory',
  parts: { api: true },
  settings: { url: { type: 'string', default: 'http://memory', share: 'read' } },
  secrets: [{ name: 'token', share: 'read' }],
  databases: { notes: { share: 'read' } },
} as Agentage;

const sync = () =>
  tempPackage({
    'package.json': json({ ...API_MANIFEST, agentage: AGENTAGE }),
    'dist/cli/index.js': CLI,
    'migrations/sqlite/state/001-hits.sql': 'create table hits (id integer primary key);',
  });

const memory = () =>
  tempPackage({ 'migrations/sqlite/notes/001-notes.sql': 'create table notes (body text);' });

const run = async (
  o: Partial<Parameters<typeof runCommand>[0]> & { dir: string; command: string }
) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCommand({
    argv: ['--json'],
    stdout: (t) => void out.push(t),
    stderr: (t) => void err.push(t),
    ...o,
  });
  return { code, out: out.join(''), err: err.join('') };
};

describe('runCommand with resolved values', () => {
  it('gives ctx own settings, shared and used values and own secrets', async () => {
    const shared = resolveShared(AGENTAGE, new Map([['memory', MEMORY]]), {
      settings: { shared: { nick: 'vova' } },
      secrets: { tasks: { 'api-key': 'k' }, memory: { token: 't' } },
    });
    const { code, out } = await run({ dir: await sync(), command: 'show', shared });
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({
      settings: { level: 1 },
      nick: 'vova',
      url: 'http://memory',
      token: 't',
      key: 'k',
    });
  });

  it('opens own and used databases in the data dir and closes them when the command ends', async () => {
    const dataDir = await tempDir('agentage-cli-db-');
    const shared = resolveShared(AGENTAGE, new Map([['memory', MEMORY]]), {});
    const at = { dir: await sync(), dataDir, shared, owners: { memory: await memory() } };
    expect(JSON.parse((await run({ ...at, command: 'count' })).out)).toEqual({ n: 1 });
    expect(JSON.parse((await run({ ...at, command: 'count' })).out)).toEqual({ n: 2 });
    expect(JSON.parse((await run({ ...at, command: 'peek' })).out)).toEqual([]);
  });

  it('without values: defaults, a used database is UNAVAILABLE, a missing secret names itself', async () => {
    const dir = await sync();
    const peek = await run({ dir, command: 'peek', dataDir: await tempDir() });
    expect(peek.code).toBe(1);
    expect(peek.err).toContain('database memory.notes: this host resolved no owner for it');
    const secret = await run({ dir, command: 'secret' });
    expect(secret.err).toContain('secret api-key: declared, but the host gave no value');
    expect(await checkCli(dir)).toBeNull();
  });

  it('reads an optional secret with no value as undefined', async () => {
    const dir = await sync();
    const manifest = { ...API_MANIFEST, agentage: AGENTAGE, agentageOptionalSecrets: ['api-key'] };
    await writeFile(join(dir, 'package.json'), json(manifest));
    const secret = await run({ dir, command: 'secret' });
    expect(secret.code).toBe(0);
    expect(secret.err).not.toContain('no value');
  });
});
