import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json, SPEC_MANIFEST, tempPackage } from '../test-support/packages.js';
import { createTestStore, type TestStore } from './test-store.js';

const pool = vi.hoisted(() => ({
  store: undefined as TestStore | undefined,
  ended: 0,
  opened: [] as unknown[],
}));

// A package with no postgres store: with the data names alone, the post is its whole migrate job.
const NO_STORE = {
  ...SPEC_MANIFEST,
  agentage: {
    ...SPEC_MANIFEST.agentage,
    parts: { pages: true, ui: true, api: true, mcp: true, worker: true, cli: true },
    databases: { lite: { type: 'sqlite' } },
  },
};

// The entry builds a pg pool from env; here that pool is an in-process store, booted in a hook.
vi.mock('./store.js', () => ({
  MIGRATE_TIMEOUTS: { connectMs: 10_000, statementMs: 300_000 },
  createStore: (_env: unknown, _log: unknown, timeouts: unknown) => {
    pool.opened.push(timeouts);
    return { query: pool.store?.query, end: async () => void (pool.ended += 1) };
  },
}));

const run = async (dir: string) => {
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  vi.resetModules();
  await import('./migrate.js');
};

let stdout: string[];
let stderr: string[];
beforeEach(async () => {
  pool.store = createTestStore(async () => undefined);
  await pool.store.query('select 1');
  Object.assign(pool, { ended: 0, opened: [] });
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => stdout.push(String(text)) > 0);
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => stderr.push(String(text)) > 0);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await pool.store?.close();
});

describe('the migrate entry', () => {
  it('migrates the package in the working folder and prints the summary', async () => {
    const dir = await tempPackage({
      'package.json': json(SPEC_MANIFEST),
      'migrations/001-ticks.sql': 'create table ticks (id int);',
      'seeds/001-hello.sql': 'insert into ticks values (1);',
    });
    await run(dir);
    expect(stdout).toEqual(['{"migrations":1,"applied":1,"seeds":1,"seedsBefore":0}\n']);
    expect(pool.opened).toEqual([{ connectMs: 10_000, statementMs: 300_000 }]);
    expect(pool.ended).toBe(1);
  });

  it('exits 1 on a bad migration, the log naming the file, and prints no summary', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const dir = await tempPackage({
      'package.json': json(SPEC_MANIFEST),
      'migrations/001-ticks.sql': 'create tabel ticks (id int);',
    });
    await run(dir);
    expect(exit).toHaveBeenCalledWith(1);
    expect(stdout).toEqual([]);
    expect(JSON.parse(stderr.join(''))).toMatchObject({
      level: 'error',
      extension: 'probe',
      msg: expect.stringMatching(/^Error: migration 001-ticks\.sql failed: syntax error/),
    });
  });

  it('logs the error and exits 1 when the package is not an extension', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    await run(await tempPackage({ 'package.json': json({ name: 'x' }) }));
    expect(exit).toHaveBeenCalledWith(1);
    expect(stdout).toEqual([]);
    expect(pool.opened).toEqual([]);
    expect(JSON.parse(stderr.join(''))).toMatchObject({
      level: 'error',
      extension: 'unknown',
      part: 'migrate',
      msg: expect.stringMatching(/^Error: invalid agentage manifest in package\.json: version: /),
    });
  });

  it('with the data names and no store file: the files go to the data service, and no store is opened', async () => {
    const KEY = 'cd'.repeat(32);
    const SQL = 'create table entries (id integer primary key, label text);\n';
    const key = join(await tempPackage({ key: `${KEY}\n` }), 'key');
    const posts: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      posts.push({
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)),
      });
      return Response.json({ success: true, data: { stored: ['001-entries.sql'] } });
    });
    vi.stubEnv('AGENTAGE_DATA_URL', 'http://data-test_data:8080');
    vi.stubEnv('AGENTAGE_DATA_MIGRATE_KEY_FILE', key);
    await run(
      await tempPackage({
        'package.json': json(NO_STORE),
        'migrations/sqlite/lite/001-entries.sql': SQL,
      })
    );
    expect(pool.opened).toEqual([]);
    expect(stdout).toEqual(['{"postgres":[],"sqlite":["lite"]}\n']);
    expect(posts).toEqual([
      {
        url: 'http://data-test_data:8080/v1/migrate/lite',
        headers: { 'content-type': 'application/json', 'x-agentage-service': KEY },
        body: { files: [{ name: '001-entries.sql', sql: SQL }] },
      },
    ]);
  });

  it('with the data names and a postgres data database: its files go first, then the SQLite ones', async () => {
    const key = join(await tempPackage({ key: `${'cd'.repeat(32)}\n` }), 'key');
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ success: true, data: { applied: ['001-tables.sql'] } });
    });
    vi.stubEnv('AGENTAGE_DATA_URL', 'http://data-test_data:8080');
    vi.stubEnv('AGENTAGE_DATA_MIGRATE_KEY_FILE', key);
    const PG = 'create table entries (id serial primary key, body text);\n';
    const LITE = 'create table entries (id integer primary key, body text);\n';
    await run(
      await tempPackage({
        'package.json': json({
          ...NO_STORE,
          agentage: {
            ...NO_STORE.agentage,
            databases: { lite: { type: 'sqlite' }, pg: { type: 'postgres' } },
          },
        }),
        'migrations/sqlite/lite/001-entries.sql': LITE,
        'migrations/postgres/pg/001-tables.sql': PG,
      })
    );
    expect(pool.opened).toEqual([]);
    expect(stdout).toEqual(['{"postgres":["pg"],"sqlite":["lite"]}\n']);
    expect(posts).toEqual([
      {
        url: 'http://data-test_data:8080/v1/migrate/pg',
        body: { files: [{ name: '001-tables.sql', sql: PG }] },
      },
      {
        url: 'http://data-test_data:8080/v1/migrate/lite',
        body: { files: [{ name: '001-entries.sql', sql: LITE }] },
      },
    ]);
  });

  it('with the data names and no store file: a package with a postgres store stops the job before any post', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const posts: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (posts.push(String(url)), Response.json({})));
    vi.stubEnv('AGENTAGE_DATA_URL', 'http://data-test_data:8080');
    vi.stubEnv(
      'AGENTAGE_DATA_MIGRATE_KEY_FILE',
      join(await tempPackage({ key: 'cd'.repeat(32) }), 'key')
    );
    await run(
      await tempPackage({
        'package.json': json({
          ...SPEC_MANIFEST,
          agentage: { ...SPEC_MANIFEST.agentage, databases: { lite: { type: 'sqlite' } } },
        }),
        'migrations/sqlite/lite/001-entries.sql':
          'create table entries (id integer primary key);\n',
      })
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(posts).toEqual([]);
    expect(pool.opened).toEqual([]);
    expect(stdout).toEqual([]);
    expect(JSON.parse(stderr.join(''))).toMatchObject({
      msg: 'Error: migrate needs AGENTAGE_STORE_URL_FILE',
    });
  });

  it('with the store file and the data names: one line holds the store result and `sqlite`', async () => {
    const KEY = 'cd'.repeat(32);
    const SQL = 'create table entries (id integer primary key, label text);\n';
    vi.stubGlobal('fetch', async () => Response.json({ success: true, data: {} }));
    vi.stubEnv('AGENTAGE_STORE_URL_FILE', '/nowhere');
    vi.stubEnv('AGENTAGE_DATA_URL', 'http://data-test_data:8080');
    vi.stubEnv('AGENTAGE_DATA_MIGRATE_KEY_FILE', join(await tempPackage({ key: KEY }), 'key'));
    await run(
      await tempPackage({
        'package.json': json({
          ...SPEC_MANIFEST,
          agentage: { ...SPEC_MANIFEST.agentage, databases: { lite: { type: 'sqlite' } } },
        }),
        'migrations/001-ticks.sql': 'create table ticks (id int);',
        'migrations/sqlite/lite/001-entries.sql': SQL,
      })
    );
    expect(pool.ended).toBe(1);
    expect(stdout).toEqual([
      '{"migrations":1,"applied":1,"seeds":0,"seedsBefore":0,"postgres":[],"sqlite":["lite"]}\n',
    ]);
  });
});
