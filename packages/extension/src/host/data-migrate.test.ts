import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateManifest } from '../manifest/read-manifest.js';
import { recordedLog } from '../test-support/http.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import {
  MIGRATE_KEY_ENV,
  MIGRATE_WAIT_MS,
  migrateTargetOf,
  PG_FILE_WAIT_MS,
  postPostgresMigrations,
  postSqliteMigrations,
} from './data-migrate.js';

const PKG = validateManifest({
  ...API_MANIFEST,
  agentage: {
    ...API_MANIFEST.agentage,
    databases: {
      lite: {},
      plain: {},
      shared: { global: true },
      tree: { type: 'git' },
      both: { type: { local: 'sqlite', cloud: 'postgres' } },
      pg: { type: 'postgres' },
      pshared: { type: 'postgres', global: true },
    },
  },
});
const KEY = 'cd'.repeat(32);
const URL = 'http://data-test_data:8080';
const SQL = (table: string) => `create table ${table} (id integer primary key);\n`;
const PGSQL = (table: string) => `create table ${table} (id serial primary key);\n`;

// The package of the migrate job: files for three own databases, one of them of another type.
const packageOf = () =>
  tempPackage({
    'package.json': json(PKG),
    'migrations/sqlite/lite/002-index.sql': SQL('idx'),
    'migrations/sqlite/lite/001-entries.sql': SQL('entries'),
    'migrations/sqlite/plain/001-rows.sql': SQL('rows'),
    'migrations/sqlite/shared/001-x.sql': SQL('x'),
    'migrations/sqlite/tree/001-x.sql': SQL('y'),
    'migrations/sqlite/both/001-x.sql': SQL('z'),
    'migrations/postgres/pg/002-index.sql': PGSQL('idx'),
    'migrations/postgres/pg/001-entries.sql': PGSQL('entries'),
    'migrations/postgres/both/001-x.sql': PGSQL('both'),
    'migrations/postgres/pshared/001-x.sql': PGSQL('shared'),
    'migrations/postgres/lite/001-x.sql': PGSQL('not a postgres database'),
    'migrations/001-store.sql': 'create table store (id int);',
  });

type Sent = { url: string; headers: Record<string, string>; body: unknown };
let sent: Sent[];
let reply: () => Response;
const stub: typeof fetch = async (url, init) => {
  sent.push({
    url: String(url),
    headers: init?.headers as Record<string, string>,
    body: JSON.parse(String(init?.body)),
  });
  return reply();
};
const target = (via: typeof fetch = stub) => ({ url: URL, migrateKey: KEY, fetch: via });
const errorOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (e: unknown) => e as Error
  );

beforeEach(() => {
  sent = [];
  reply = () => Response.json({ success: true, data: { applied: ['001-entries.sql'] } });
});

describe('migrateTargetOf: the data names of a migrate job', () => {
  it('none: no cloud SQLite database here; one alone stops the job', async () => {
    expect(await migrateTargetOf({})).toBeUndefined();
    const file = join(await tempPackage({ key: `${KEY}\n` }), 'key');
    await expect(migrateTargetOf({ AGENTAGE_DATA_URL: URL })).rejects.toThrow(
      `AGENTAGE_DATA_URL and ${MIGRATE_KEY_ENV} are set together or not at all`
    );
    await expect(migrateTargetOf({ [MIGRATE_KEY_ENV]: file })).rejects.toThrow(
      'are set together or not at all'
    );
  });

  it('both: the URL without its trailing slashes and the key of the file', async () => {
    const dir = await tempPackage({ key: `${KEY}\n`, short: 'abcd\n' });
    expect(
      await migrateTargetOf({
        AGENTAGE_DATA_URL: `${URL}/`,
        [MIGRATE_KEY_ENV]: join(dir, 'key'),
      })
    ).toEqual({ url: URL, migrateKey: KEY });
    const bad = await errorOf(
      migrateTargetOf({ AGENTAGE_DATA_URL: URL, [MIGRATE_KEY_ENV]: join(dir, 'short') })
    );
    expect(bad?.message).toBe(`${MIGRATE_KEY_ENV}: the key is not 32 to 256 hex`);
    const wrongUrl = await errorOf(
      migrateTargetOf({
        AGENTAGE_DATA_URL: 'data-test_data:8080',
        [MIGRATE_KEY_ENV]: join(dir, 'key'),
      })
    );
    expect(wrongUrl?.message).toBe('AGENTAGE_DATA_URL: not an http(s) URL');
  });
});

describe('postSqliteMigrations: the files of the own SQLite databases to the data service', () => {
  it('one post for each own SQLite database, in the order of the manifest, the whole set in name order', async () => {
    const { log, lines } = recordedLog();
    const dir = await packageOf();
    expect(await postSqliteMigrations(PKG, dir, target(), log)).toEqual(['lite', 'plain']);
    const headers = { 'content-type': 'application/json', 'x-agentage-service': KEY };
    expect(sent).toEqual([
      {
        url: `${URL}/v1/migrate/lite`,
        headers,
        body: {
          files: [
            { name: '001-entries.sql', sql: SQL('entries') },
            { name: '002-index.sql', sql: SQL('idx') },
          ],
        },
      },
      {
        url: `${URL}/v1/migrate/plain`,
        headers,
        body: { files: [{ name: '001-rows.sql', sql: SQL('rows') }] },
      },
    ]);
    expect(lines).toMatchObject([
      {
        level: 'info',
        msg: 'sqlite migrations stored in the data service',
        database: 'lite',
        files: 2,
      },
      {
        level: 'info',
        msg: 'sqlite migrations stored in the data service',
        database: 'plain',
        files: 1,
      },
    ]);
  });

  it('a global sqlite database goes too for a system extension, never a global postgres one', async () => {
    const system = validateManifest({ ...PKG, agentage: { ...PKG.agentage, system: true } });
    const { log } = recordedLog();
    const dir = await packageOf();
    expect(await postSqliteMigrations(system, dir, target(), log)).toEqual([
      'lite',
      'plain',
      'shared',
    ]);
    expect(sent.at(-1)?.url).toBe(`${URL}/v1/migrate/shared`);
    sent = [];
    expect(await postPostgresMigrations(system, dir, target(), log)).toEqual(['both', 'pg']);
  });

  it('a refusal of the service stops the job with the route, the status and the reason; the key is never in it', async () => {
    const dir = await packageOf();
    reply = () =>
      Response.json(
        {
          success: false,
          error: {
            code: 'MIGRATION_CHANGED',
            message: '001-entries.sql was stored with other content or is gone',
          },
        },
        { status: 409 }
      );
    const err = await errorOf(postSqliteMigrations(PKG, dir, target(), recordedLog().log));
    expect(err?.message).toBe(
      'database lite: POST /v1/migrate/lite answered 409 MIGRATION_CHANGED: 001-entries.sql was stored with other content or is gone'
    );
    reply = () =>
      Response.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Needs a migrate key' } },
        { status: 401 }
      );
    const wrongKey = await errorOf(postSqliteMigrations(PKG, dir, target(), recordedLog().log));
    expect(wrongKey?.message).toBe(
      'database lite: POST /v1/migrate/lite answered 401 UNAUTHORIZED: Needs a migrate key'
    );
    expect(String(wrongKey?.message)).not.toContain(KEY);
  });

  it('the first database stored, a refusal of the second stops the job there', async () => {
    const dir = await packageOf();
    let post = 0;
    reply = () =>
      ++post === 1
        ? Response.json({ success: true, data: {} })
        : Response.json(
            {
              success: false,
              error: {
                code: 'MIGRATION_CHANGED',
                message: '001-rows.sql was stored with other content or is gone',
              },
            },
            { status: 409 }
          );
    const err = await errorOf(postSqliteMigrations(PKG, dir, target(), recordedLog().log));
    expect(err?.message).toBe(
      'database plain: POST /v1/migrate/plain answered 409 MIGRATION_CHANGED: 001-rows.sql was stored with other content or is gone'
    );
    expect(sent.map((s) => s.url)).toEqual([`${URL}/v1/migrate/lite`, `${URL}/v1/migrate/plain`]);
  });

  it('a service that cannot be reached, or one with no answer in time, is named and stops the job', async () => {
    const dir = await packageOf();
    const down = await errorOf(
      postSqliteMigrations(
        PKG,
        dir,
        target(async () => {
          throw new TypeError('fetch failed');
        }),
        recordedLog().log
      )
    );
    expect(down?.message).toBe('POST /v1/migrate/lite: the data service is not reachable');
    const slow = await errorOf(
      postSqliteMigrations(
        PKG,
        dir,
        target(async () => {
          throw new DOMException('time out', 'TimeoutError');
        }),
        recordedLog().log
      )
    );
    expect(slow?.message).toBe(`POST /v1/migrate/lite: no answer in ${MIGRATE_WAIT_MS} ms`);
  });
});

describe('postPostgresMigrations: the files of the own postgres databases to the data service', () => {
  it('one post for each own postgres database of the cloud, in the order of the manifest, the whole set in name order', async () => {
    const { log, lines } = recordedLog();
    const dir = await packageOf();
    expect(await postPostgresMigrations(PKG, dir, target(), log)).toEqual(['both', 'pg']);
    const headers = { 'content-type': 'application/json', 'x-agentage-service': KEY };
    expect(sent).toEqual([
      {
        url: `${URL}/v1/migrate/both`,
        headers,
        body: { files: [{ name: '001-x.sql', sql: PGSQL('both') }] },
      },
      {
        url: `${URL}/v1/migrate/pg`,
        headers,
        body: {
          files: [
            { name: '001-entries.sql', sql: PGSQL('entries') },
            { name: '002-index.sql', sql: PGSQL('idx') },
          ],
        },
      },
    ]);
    expect(lines).toMatchObject([
      {
        level: 'info',
        msg: 'postgres migrations run by the data service',
        database: 'both',
        files: 1,
      },
      {
        level: 'info',
        msg: 'postgres migrations run by the data service',
        database: 'pg',
        files: 2,
      },
    ]);
  });

  it('a refusal of the service stops the job with the route, the status and the reason', async () => {
    reply = () =>
      Response.json(
        {
          success: false,
          error: { code: 'BAD_SQL', message: 'not allowed: security definer f()' },
        },
        { status: 400 }
      );
    const err = await errorOf(
      postPostgresMigrations(PKG, await packageOf(), target(), recordedLog().log)
    );
    expect(err?.message).toBe(
      'database both: POST /v1/migrate/both answered 400 BAD_SQL: not allowed: security definer f()'
    );
    expect(sent).toHaveLength(1);
  });

  it('waits for the run of the service: 60 s and 5 minutes for each file of the set', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      await postPostgresMigrations(PKG, await packageOf(), target(), recordedLog().log);
      // The first database has one file, the second two.
      expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([
        MIGRATE_WAIT_MS + PG_FILE_WAIT_MS,
        MIGRATE_WAIT_MS + 2 * PG_FILE_WAIT_MS,
      ]);
    } finally {
      timeout.mockRestore();
    }
    // A SQLite set is only checked by the service: the wait of one minute stays (two own SQLite databases here).
    const waits = vi.spyOn(AbortSignal, 'timeout');
    try {
      await postSqliteMigrations(PKG, await packageOf(), target(), recordedLog().log);
      expect(waits.mock.calls.map(([ms]) => ms)).toEqual([MIGRATE_WAIT_MS, MIGRATE_WAIT_MS]);
    } finally {
      waits.mockRestore();
    }
  });

  it('a postgres post that gets no answer in its wait is named with that wait', async () => {
    reply = () => {
      throw new DOMException('time out', 'TimeoutError');
    };
    const err = await errorOf(
      postPostgresMigrations(PKG, await packageOf(), target(), recordedLog().log)
    );
    expect(err?.message).toBe(
      `POST /v1/migrate/both: no answer in ${MIGRATE_WAIT_MS + PG_FILE_WAIT_MS} ms`
    );
  });
});
