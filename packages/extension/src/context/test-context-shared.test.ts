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
