import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../test-support/packages.js';
import {
  databaseFile,
  legacyDatabaseFile,
  moveLegacyDatabase,
  type DatabasePlace,
  gitDir,
  postgresDir,
} from './database-path.js';

const placeOf = async (more: Partial<DatabasePlace> = {}): Promise<DatabasePlace> => ({
  dataDir: await tempDir('agentage-path-'),
  ownerId: 'memory',
  name: 'notes',
  ...more,
});

const put = async (file: string, text: string) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
};

describe('databaseFile', () => {
  it('is data/<user>/<extension>/sqlite/<name>/db.sqlite', async () => {
    const p = await placeOf({ user: 'u_a' });
    expect(databaseFile(p)).toBe(join(p.dataDir, 'u_a', 'memory', 'sqlite', 'notes', 'db.sqlite'));
  });

  it('uses _local with no user and _global for a global database', async () => {
    const p = await placeOf();
    expect(databaseFile(p)).toContain(join(p.dataDir, '_local', 'memory'));
    expect(databaseFile({ ...p, user: 'u_a', global: true })).toContain(join(p.dataDir, '_global'));
  });

  it.each([
    'a/b',
    '..',
    'a..b',
    '.hidden',
    '',
    'memory',
    '_global',
    'x y',
    'a\\b',
    'a@b.c',
    'u'.repeat(65),
  ])('refuses the user %j', async (user) => {
    expect(() =>
      databaseFile({ ...{ dataDir: '/d', ownerId: 'memory', name: 'n' }, user })
    ).toThrow('safe folder name');
  });

  it('refuses a bad owner or name', () => {
    const p = { dataDir: '/d', ownerId: 'memory', name: 'notes' };
    expect(() => databaseFile({ ...p, ownerId: '../x' })).toThrow('extension id');
    expect(() => databaseFile({ ...p, name: '../x' })).toThrow('database name');
  });

  it('puts a local postgres or git database beside the sqlite file, with the same checks', () => {
    const p = { dataDir: '/d', ownerId: 'memory', name: 'notes', user: 'u_a' };
    expect(postgresDir(p)).toBe(join('/d', 'u_a', 'memory', 'postgres', 'notes'));
    expect(gitDir(p)).toBe(join('/d', 'u_a', 'memory', 'git', 'notes'));
    expect(gitDir({ ...p, global: true })).toBe(join('/d', '_global', 'memory', 'git', 'notes'));
    expect(() => gitDir({ ...p, name: '../x' })).toThrow('database name');
    expect(() => gitDir({ ...p, user: 'bad user' })).toThrow('safe folder name');
  });
});

describe('moveLegacyDatabase', () => {
  it('moves the file with its -wal and -shm once, and logs one line', async () => {
    const p = await placeOf({ user: 'u_a' });
    const old = legacyDatabaseFile(p);
    for (const side of ['', '-wal', '-shm']) await put(old + side, `old${side}`);
    const lines: string[] = [];
    await moveLegacyDatabase(p, (line) => lines.push(line));
    const file = databaseFile(p);
    for (const side of ['', '-wal', '-shm']) {
      expect(await readFile(file + side, 'utf8')).toBe(`old${side}`);
      expect(existsSync(old + side)).toBe(false);
    }
    await moveLegacyDatabase(p, (line) => lines.push(line));
    expect(lines).toHaveLength(1);
  });

  it('an existing new file wins, the old file stays and a line says so', async () => {
    const p = await placeOf();
    await put(legacyDatabaseFile(p), 'old');
    await put(databaseFile(p), 'new');
    const lines: string[] = [];
    await moveLegacyDatabase(p, (line) => lines.push(line));
    expect(lines).toEqual([expect.stringContaining('old database file kept')]);
    expect(await readFile(databaseFile(p), 'utf8')).toBe('new');
    expect(await readFile(legacyDatabaseFile(p), 'utf8')).toBe('old');
  });

  it('does nothing when there is no old file', async () => {
    const p = await placeOf();
    await moveLegacyDatabase(p, () => undefined);
    expect(existsSync(dirname(databaseFile(p)))).toBe(false);
  });

  it('a failed move fails the open with a clear error and leaves the old files', async () => {
    const p = await placeOf();
    await put(legacyDatabaseFile(p), 'old');
    await put(legacyDatabaseFile(p) + '-wal', 'wal');
    await put(join(dirname(databaseFile(p)), 'db.sqlite-wal', 'blocker'), 'x');
    await expect(moveLegacyDatabase(p, () => undefined)).rejects.toThrow(/cannot move/);
    expect(await readFile(legacyDatabaseFile(p), 'utf8')).toBe('old');
    expect(await readFile(legacyDatabaseFile(p) + '-wal', 'utf8')).toBe('wal');
    expect(existsSync(databaseFile(p))).toBe(false);
  });
});
