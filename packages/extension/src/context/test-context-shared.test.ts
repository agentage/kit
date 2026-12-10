import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { createTestContext } from './test-context.js';

const AGENTAGE = {
  id: 'tasks',
  parts: { api: true },
  settings: {
    level: { type: 'integer', default: 1 },
    'shared.nick': { type: 'string', default: 'friend' },
  },
  secrets: ['api-key'],
  databases: { state: {} },
  uses: { settings: ['memory.url'], databases: ['memory.notes:write'] },
};

const inPackage = async () => {
  const dir = await tempPackage({
    'package.json': json({ ...API_MANIFEST, agentage: AGENTAGE }),
    'migrations/sqlite/state/001-hits.sql': 'create table hits (id integer primary key);',
  });
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
};

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  vi.restoreAllMocks();
});

describe('createTestContext shared members', () => {
  it('reads qualified values the test gives and checks keys against ./package.json', async () => {
    await inPackage();
    const ctx = createTestContext({
      settings: { level: 3 },
      secrets: { apiKey: 'k' },
      shared: { settings: { 'memory.url': 'http://m' } },
    });
    closers.push(ctx.close);
    expect(ctx.setting('tasks.level')).toBe(3);
    expect(ctx.setting('shared.nick')).toBe('friend');
    expect(ctx.setting('memory.url')).toBe('http://m');
    expect(ctx.secret('tasks.api-key')).toBe('k');
    expect(() => ctx.setting('memory.depth')).toThrow('agentage.uses.settings');
  });

  it('gives a throwaway database per name with the own migrations', async () => {
    await inPackage();
    const ctx = createTestContext({});
    closers.push(ctx.close);
    await ctx.db('state').run('insert into hits default values');
    expect(await ctx.db('state').get('select count(*) as n from hits')).toEqual({ n: 1 });
    const used = ctx.db('memory.notes');
    expect(used.mode).toBe('write');
    await used.run('create table notes (body text)');
    expect(await used.all('select * from notes')).toEqual([]);
  });

  it('opens an own postgres database on PGlite, with its migrations and the rule of the cloud', async () => {
    const dir = await tempPackage({
      'package.json': json({
        ...API_MANIFEST,
        agentage: { ...AGENTAGE, databases: { state: { type: 'postgres' } } },
      }),
      'migrations/postgres/state/001-hits.sql': 'create table hits (id serial primary key)',
    });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const ctx = createTestContext({});
    closers.push(ctx.close);
    await ctx.db('state').run('insert into hits default values');
    expect(await ctx.db('state').get('select count(*)::int as n from hits')).toEqual({ n: 1 });
    // The rule of the cloud: a row of another user is refused.
    await expect(
      ctx.db('state').run("insert into hits (owner) values ('other')")
    ).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });

  it('gives a command ctx the same members', async () => {
    await inPackage();
    const ctx = createTestContext({ args: {}, settings: { level: 2 } });
    closers.push(ctx.close);
    expect(ctx.settings).toEqual({ level: 2 });
    expect(ctx.setting('tasks.level')).toBe(2);
    expect(await ctx.db('state').all('select * from hits')).toEqual([]);
  });

  it('outside an extension reads any key from the values given', () => {
    const ctx = createTestContext({ shared: { secrets: { 'other.token': 't' } } });
    closers.push(ctx.close);
    expect(ctx.secret('other.token')).toBe('t');
    expect(() => ctx.secret('other.none')).toThrow(expect.objectContaining({ code: 'NO_VALUE' }));
  });
});

describe('createTestContext defaults', () => {
  it('fills the manifest defaults of ./package.json in ctx.settings and ctx.setting', async () => {
    const agentage = {
      ...AGENTAGE,
      settings: { ...AGENTAGE.settings, nick: { type: 'string', default: '' } },
    };
    const dir = await tempPackage({ 'package.json': json({ ...API_MANIFEST, agentage }) });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const ctx = createTestContext({ settings: { level: 5 } });
    expect(ctx.settings).toEqual({ level: 5, nick: '' });
    expect(ctx.setting('tasks.nick')).toBe('');
    expect(createTestContext().settings).toEqual({ level: 1, nick: '' });
  });

  it('takes a manifest option, with explicit values winning', () => {
    const manifest = { ...API_MANIFEST, agentage: { ...AGENTAGE, id: 'other' } };
    const ctx = createTestContext({ manifest, extension: { id: 'other' } });
    expect(ctx.settings).toEqual({ level: 1 });
    expect(ctx.setting('other.level')).toBe(1);
    expect(createTestContext({ manifest, settings: { level: 9 } }).settings).toEqual({ level: 9 });
  });

  it('gives a command ctx the defaults too', () => {
    const manifest = { ...API_MANIFEST, agentage: AGENTAGE };
    const ctx = createTestContext({ args: {}, manifest, extension: { id: 'tasks' } });
    expect(ctx.settings).toEqual({ level: 1 });
  });
});
