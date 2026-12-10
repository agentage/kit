import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDatabases } from '../context/test-databases.js';
import { childEnv } from '../host/child-env.js';
import { tempDir, tempPackage, removeTempPackages } from '../test-support/packages.js';
import { GIT_FOLDERS_ENV, gitFoldersIn } from './git-database.js';
import { localDatabases } from './local-databases.js';
import { openDatabase } from './open-database.js';

const PLACE = { dataDir: '/d', ownerId: 'memory', name: 'vaults' } as const;

describe('a local git database', () => {
  it('opens a folder, gives git access to it and no remote; its SQL methods refuse', async () => {
    const dataDir = await tempDir('kit-git-data-');
    try {
      const db = await openDatabase({ ...PLACE, dataDir, mode: 'own', type: 'git', user: 'u_a' });
      const dir = join(dataDir, 'u_a', 'memory', 'git', 'vaults');
      expect(existsSync(dir)).toBe(true);
      expect(db.mode).toBe('own');
      expect(db.remote).toBeUndefined();
      expect(db.git?.cwd).toBe(dir);
      expect(() => db.admin('ticket 1', { user: 'u_2' })).toThrow(
        expect.objectContaining({ code: 'LOCAL_ADMIN' })
      );
      expect(db.git?.env).toMatchObject({
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: 'file:http:https',
      });
      for (const refused of [
        () => db.all('SELECT 1'),
        () => db.get('SELECT 1'),
        () => db.run('SELECT 1'),
        () => db.batch([{ sql: 'SELECT 1' }]),
      ])
        await expect(refused()).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
          message: 'database vaults: git has no SQL, use git',
        });
      // The package runs git in the folder with that env.
      execFileSync('git', ['init', '-q', '--bare', 'main.git'], { cwd: dir, env: db.git?.env });
      expect(existsSync(join(dir, 'main.git', 'HEAD'))).toBe(true);
      db.close();
    } finally {
      await removeTempPackages();
    }
  });

  it('refuses a used git database: its folder is of another owner', async () => {
    for (const mode of ['read', 'write'] as const)
      await expect(openDatabase({ ...PLACE, mode, type: 'git' })).rejects.toMatchObject({
        code: 'UNAVAILABLE',
        message: 'database vaults: a used git database is not served on this host for now',
      });
  });

  it('is there through ctx.db() on the cli and in a test: the folder, then git access', async () => {
    const [dataDir, ownerDir] = await Promise.all([tempDir('kit-git-data-'), tempPackage({})]);
    const targets = {
      vaults: { owner: 'gitdb', name: 'vaults', mode: 'own' as const, type: 'git' as const },
    };
    const cli = localDatabases({ dataDir, owners: { gitdb: ownerDir }, targets });
    const test = testDatabases('gitdb', {
      id: 'gitdb',
      parts: { api: true },
      databases: { vaults: { type: 'git' } },
    });
    try {
      for (const db of [cli.provider('vaults'), test.provider('vaults')]) {
        const dir = db.git?.cwd ?? '/nowhere';
        expect(existsSync(dir)).toBe(true);
        execFileSync('git', ['init', '-q', '--bare', 'main.git'], { cwd: dir, env: db.git?.env });
        await expect(db.all('SELECT 1')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      }
      expect(cli.provider('vaults').git?.cwd).toBe(
        join(dataDir, '_local', 'gitdb', 'git', 'vaults')
      );
    } finally {
      await cli.close();
      await test.close();
      await removeTempPackages();
    }
  });
});

const SPEC = {
  id: 'memory',
  dir: '/pkg',
  dataDir: '/data/memory',
  settings: {},
  secrets: {},
  origin: 'http://127.0.0.1',
};

describe('the git folders of a child in its env', () => {
  it('go in as one value by name, and come back as they went', () => {
    expect(childEnv(SPEC, '/run/secrets')).not.toHaveProperty(GIT_FOLDERS_ENV);
    const env = childEnv(
      { ...SPEC, gitFolders: { vaults: '/data/u/memory/git/vaults' } },
      '/run/secrets'
    );
    expect(gitFoldersIn(env)).toEqual({ vaults: '/data/u/memory/git/vaults' });
  });

  it('read as none when the value is absent or damaged', () => {
    expect(gitFoldersIn({})).toEqual({});
    expect(gitFoldersIn({ [GIT_FOLDERS_ENV]: '{' })).toEqual({});
    expect(gitFoldersIn({ [GIT_FOLDERS_ENV]: '["a"]' })).toEqual({});
    expect(gitFoldersIn({ [GIT_FOLDERS_ENV]: JSON.stringify({ a: 1, b: '/x' }) })).toEqual({
      b: '/x',
    });
  });
});
