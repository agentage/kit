import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { tempDir, removeTempPackages } from '../test-support/packages.js';
import { noAdmin } from './database-path.js';
import { localDatabases } from './local-databases.js';
import { type DatabaseHandle } from './sqlite-database.js';

const handle = (): DatabaseHandle => ({
  mode: 'own',
  admin: noAdmin(),
  all: vi.fn(async () => [{ a: 1 }]) as DatabaseHandle['all'],
  get: vi.fn(async () => undefined),
  run: vi.fn(async () => ({ changes: 0, lastInsertRowid: 0 })),
  batch: vi.fn(async () => undefined),
  close: vi.fn(),
});

const TARGETS = {
  state: { owner: 'sync', name: 'state', mode: 'own' as const },
  'memory.notes': { owner: 'memory', name: 'notes', mode: 'write' as const },
};

describe('localDatabases', () => {
  it('opens a name once, on its first call, and closes it at the end', async () => {
    const one = handle();
    const open = vi.fn(async () => one);
    const dbs = localDatabases({
      dataDir: '/data',
      owners: { sync: '/pkg' },
      targets: TARGETS,
      open,
    });
    const db = dbs.provider('state');
    expect(open).not.toHaveBeenCalled();
    expect(dbs.provider('state')).toBe(db);
    expect(await db.all('select 1')).toEqual([{ a: 1 }]);
    await db.get('select 1');
    await db.run('select 1');
    await db.batch([]);
    expect(open.mock.calls).toEqual([
      [{ dataDir: '/data', ownerId: 'sync', ownerDir: '/pkg', name: 'state', mode: 'own' }],
    ]);
    await dbs.close();
    expect(one.close).toHaveBeenCalledOnce();
  });

  it('says UNAVAILABLE for no data dir, no target or an owner not installed', () => {
    const base = { owners: { sync: '/pkg' }, targets: TARGETS };
    expect(() => localDatabases(base).provider('state')).toThrow('this host passes no data dir');
    const dbs = localDatabases({ ...base, dataDir: '/data' });
    expect(() => dbs.provider('memory.notes')).toThrow('memory is not installed');
    expect(() => dbs.provider('other')).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE', message: expect.stringContaining('no owner') })
    );
  });

  it('refuses a used git database, which is the folder of another owner', () => {
    const targets = { 'memory.notes': { ...TARGETS['memory.notes'], type: 'git' as const } };
    const dbs = localDatabases({ dataDir: '/d', owners: { memory: '/p' }, targets });
    expect(() => dbs.provider('memory.notes')).toThrow(
      expect.objectContaining({
        code: 'UNAVAILABLE',
        message: 'database memory.notes: a used git database is not served on this host for now',
      })
    );
  });

  it('names the type git in the open input of an own git database, with git on the handle', async () => {
    const dataDir = await tempDir('kit-git-data-');
    const open = vi.fn(async () => handle());
    const targets = {
      state: { owner: 'memory', name: 'state', mode: 'own' as const, type: 'git' as const },
    };
    try {
      const dbs = localDatabases({ dataDir, owners: { memory: '/p' }, targets, open });
      expect(() => dbs.provider('state').admin('t', { user: 'u' })).toThrow(
        expect.objectContaining({ code: 'LOCAL_ADMIN' })
      );
      expect(dbs.provider('state').git?.cwd).toBe(
        join(dataDir, '_local', 'memory', 'git', 'state')
      );
      await dbs.provider('state').all('SELECT 1');
      expect(open).toHaveBeenCalledWith({
        dataDir,
        ownerId: 'memory',
        ownerDir: '/p',
        name: 'state',
        mode: 'own',
        type: 'git',
      });
    } finally {
      await removeTempPackages();
    }
  });

  it('names the type postgres in the open input, and no type for sqlite', async () => {
    const open = vi.fn(async () => handle());
    const targets = { state: { ...TARGETS.state, type: 'postgres' as const } };
    const dbs = localDatabases({ dataDir: '/d', owners: { sync: '/p' }, targets, open });
    void dbs.provider('state').mode;
    expect(open).not.toHaveBeenCalled();
    await dbs.provider('state').all('select 1');
    expect(open).toHaveBeenCalledWith({
      dataDir: '/d',
      ownerId: 'sync',
      ownerDir: '/p',
      name: 'state',
      mode: 'own',
      type: 'postgres',
    });
  });

  it('closes nothing after a failed open', async () => {
    const open = vi.fn(async () => Promise.reject(new Error('locked')));
    const dbs = localDatabases({ dataDir: '/d', owners: { sync: '/p' }, targets: TARGETS, open });
    await expect(dbs.provider('state').all('select 1')).rejects.toThrow('locked');
    await expect(dbs.close()).resolves.toBeUndefined();
  });
});

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]
  );

// A sealed child runs with --no-experimental-sqlite: a static import would stop it loading at all.
describe('node:sqlite', () => {
  it('is imported only dynamically or for types', () => {
    const src = resolve(import.meta.dirname, '..');
    const statics = files(src)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) =>
        /^import (?!type )[^;]*from 'node:sqlite'/m.test(readFileSync(file, 'utf8'))
      );
    expect(statics).toEqual([]);
  });
});
