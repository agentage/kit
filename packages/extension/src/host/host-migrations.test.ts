import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostedPackage } from '../test-support/hosted-fixture.js';
import { recordedLog } from '../test-support/http.js';
import { json, tempPackage } from '../test-support/packages.js';
import { migrate } from '../store/migrations.js';
import { createTestStore } from '../store/test-store.js';
import { migrateHost, migrationsCheck, pendingMigrations } from './host-migrations.js';

const SECRET = 'pw-never-printed';

describe('pendingMigrations and migrationsCheck', () => {
  it('names every migration on a store with no ledger, none once the migrate job ran', async () => {
    const dir = await hostedPackage();
    const store = createTestStore(async () => undefined);
    expect(await pendingMigrations(store, dir)).toEqual([
      'kit:001-job-runs',
      'kit:002-own-table',
      '001-hits.sql',
    ]);
    const { log, lines } = recordedLog();
    const check = migrationsCheck(store, dir, log);
    expect([await check(), await check()]).toEqual(['unavailable', 'unavailable']);
    expect(lines).toMatchObject([
      { level: 'warn', msg: 'migrations not applied: run the migrate job' },
    ]);
    await migrate(store, dir, recordedLog().log);
    expect(await pendingMigrations(store, dir)).toEqual([]);
    expect(await check()).toBe('ok');
    await store.close();
  });

  it('a store error other than a missing ledger passes through', async () => {
    const store = {
      query: async () => Promise.reject(Object.assign(new Error('x'), { code: '08006' })),
    };
    await expect(pendingMigrations(store, await hostedPackage())).rejects.toThrow('x');
  });
});

describe('migrateHost', () => {
  afterEach(() => vi.unstubAllGlobals());
  const pkgWith = async (parts: Record<string, unknown>) =>
    tempPackage({
      'package.json': json({
        name: 'x',
        version: '1.0.0',
        engines: { agentage: '^0.27' },
        agentage: { id: 'x', parts },
      }),
    });

  it('needs AGENTAGE_STORE_URL_FILE; a package with no postgres store has nothing to migrate', async () => {
    const dir = await hostedPackage();
    await expect(migrateHost({ AGENTAGE_EXTENSION_DIR: dir })).rejects.toThrow(
      'migrate needs AGENTAGE_STORE_URL_FILE'
    );
    // The data names alone do not make the job of a package with a postgres store: nothing is posted.
    const posts: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (posts.push(String(url)), Response.json({})));
    const file = join(await tempPackage({ key: `${'cd'.repeat(32)}\n` }), 'key');
    await expect(
      migrateHost({
        AGENTAGE_EXTENSION_DIR: dir,
        AGENTAGE_DATA_URL: 'http://data-test_data:8080',
        AGENTAGE_DATA_MIGRATE_KEY_FILE: file,
      })
    ).rejects.toThrow('migrate needs AGENTAGE_STORE_URL_FILE');
    expect(posts).toEqual([]);
    const ch = await pkgWith({ api: true, store: 'clickhouse' });
    const env = { AGENTAGE_EXTENSION_DIR: ch, AGENTAGE_STORE_URL_FILE: '/nowhere' };
    expect(await migrateHost(env)).toBeUndefined();
  });

  it('a wrong URL stops the job, naming the file, never the value', async () => {
    const file = `${await tempPackage({ 'store-url': `http://u:${SECRET}@h/db` })}/store-url`;
    const env = { AGENTAGE_EXTENSION_DIR: await hostedPackage(), AGENTAGE_STORE_URL_FILE: file };
    const err = (await migrateHost(env).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/store-url: holds no postgres:\/\/ URL/);
    expect(err.message).not.toContain(SECRET);
  });

  it('with the data names: the files of the own SQLite databases go to the data service', async () => {
    const KEY = 'cd'.repeat(32);
    const SQL = 'create table entries (id integer primary key);\n';
    const file = join(await tempPackage({ key: `${KEY}\n` }), 'key');
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      async (url: string) => (posts.push(String(url)), Response.json({ success: true, data: {} }))
    );
    const dir = await dataPackage();
    await joinMigrations(dir, SQL);
    const env = {
      AGENTAGE_EXTENSION_DIR: dir,
      AGENTAGE_DATA_URL: 'http://data-test_data:8080',
      AGENTAGE_DATA_MIGRATE_KEY_FILE: file,
    };
    const lines: string[] = [];
    // No store file and no postgres store: the post is the whole job, and the return stays undefined.
    expect(await migrateHost(env, (line) => void lines.push(line))).toBeUndefined();
    expect(lines).toEqual(['{"postgres":[],"sqlite":["lite"]}\n']);
    expect(posts).toEqual(['http://data-test_data:8080/v1/migrate/lite']);
    // A store file of a package with no postgres store changes nothing: the info line, then the post.
    lines.length = 0;
    await migrateHost(
      { ...env, AGENTAGE_STORE_URL_FILE: '/nowhere' },
      (line) => void lines.push(line)
    );
    expect(lines).toEqual(['{"postgres":[],"sqlite":["lite"]}\n']);
  });

  it('with the data names: the files of the own postgres databases go first, and the line names both', async () => {
    const KEY = 'cd'.repeat(32);
    const file = join(await tempPackage({ key: `${KEY}\n` }), 'key');
    const posts: string[] = [];
    vi.stubGlobal(
      'fetch',
      async (url: string) => (posts.push(String(url)), Response.json({ success: true, data: {} }))
    );
    const PG = 'create table entries (id serial primary key, body text);\n';
    const dir = await tempPackage({
      'package.json': json({
        name: 'x',
        version: '1.0.0',
        engines: { agentage: '^0.27' },
        agentage: {
          id: 'x',
          parts: { api: true },
          databases: { pg: { type: 'postgres' }, lite: { type: 'sqlite' } },
        },
      }),
      'migrations/postgres/pg/001-entries.sql': PG,
      'migrations/sqlite/lite/001-entries.sql': 'create table entries (id integer primary key);\n',
    });
    const lines: string[] = [];
    await migrateHost(
      {
        AGENTAGE_EXTENSION_DIR: dir,
        AGENTAGE_DATA_URL: 'http://data-test_data:8080',
        AGENTAGE_DATA_MIGRATE_KEY_FILE: file,
      },
      (line) => void lines.push(line)
    );
    expect(lines).toEqual(['{"postgres":["pg"],"sqlite":["lite"]}\n']);
    expect(posts).toEqual([
      'http://data-test_data:8080/v1/migrate/pg',
      'http://data-test_data:8080/v1/migrate/lite',
    ]);
  });

  it('one data name alone stops the job before anything is posted', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (posts.push(String(url)), Response.json({})));
    const dir = await dataPackage();
    await joinMigrations(dir, 'create table entries (id integer primary key);\n');
    await expect(
      migrateHost({ AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: 'http://data-test_data:8080' })
    ).rejects.toThrow(
      'AGENTAGE_DATA_URL and AGENTAGE_DATA_MIGRATE_KEY_FILE are set together or not at all'
    );
    expect(posts).toEqual([]);
  });
});

// A package with an api part and one own SQLite database.
const dataPackage = () =>
  tempPackage({
    'package.json': json({
      name: 'x',
      version: '1.0.0',
      engines: { agentage: '^0.26' },
      agentage: { id: 'x', parts: { api: true }, databases: { lite: { type: 'sqlite' } } },
    }),
  });

// A file of the package for its own SQLite database.
const joinMigrations = async (dir: string, sql: string) => {
  await mkdir(join(dir, 'migrations', 'sqlite', 'lite'), { recursive: true });
  await writeFile(join(dir, 'migrations', 'sqlite', 'lite', '001-entries.sql'), sql);
};
