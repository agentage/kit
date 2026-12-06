import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createLog,
  type ExtensionPackage,
  migrateTargetOf,
  type MigrateTarget,
  postSqliteMigrations,
  readManifest,
} from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { as, migrationDir, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

// The real migrate client (the job of the extension image) against the real data app: no fake of either side. What a
// user's file runs comes from the files the job posts; before that, no table of the package is in a user's file.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: {
    id: 'notes',
    parts: { api: true },
    databases: {
      lite: { type: 'sqlite' },
      pg: { type: 'postgres' },
      files: { type: 'git' },
      glob: { global: true },
    },
  },
};
const NAME = '001-entries.sql';
const ENTRIES = 'CREATE TABLE entries (id INTEGER PRIMARY KEY, body TEXT);\n';
const SCHEMA = { op: 'all', sql: "SELECT name FROM sqlite_schema WHERE type = 'table'" };
const log = createLog({ extension: 'notes', part: 'migrate' });

let up: Awaited<ReturnType<typeof sqlServer>>;
let pkg: ExtensionPackage;
let dir: string;
let target: MigrateTarget;

// A package as the migrate job sees it: a file for each of four databases; only the own SQLite one is posted.
const packageOf = async (sql: string) => {
  const at = await mkdtemp(join(tmpdir(), 'contract-migrate-'));
  await writeFile(join(at, 'package.json'), JSON.stringify(MANIFEST));
  for (const name of ['lite', 'pg', 'files', 'glob']) {
    await mkdir(join(at, 'migrations', 'sqlite', name), { recursive: true });
    await writeFile(
      join(at, 'migrations', 'sqlite', name, NAME),
      name === 'lite' ? sql : 'CREATE TABLE x (y);'
    );
  }
  return at;
};

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  up = await sqlServer();
  dir = await packageOf(ENTRIES);
  pkg = await readManifest(dir);
  const keyFile = join(dir, 'migrate-key');
  await writeFile(keyFile, KEYS.notes.migrate);
  const made = await migrateTargetOf({
    AGENTAGE_DATA_URL: up.server.url,
    AGENTAGE_DATA_MIGRATE_KEY_FILE: keyFile,
  });
  if (!made) throw new Error('the data names make a target');
  target = made;
});
afterAll(() => up?.close());

describe.runIf(SQLITE_TESTS)('the migrate job of a package against the real data service', () => {
  it("before the job posts the files, no table of the package is in a user's file", async () => {
    const sql = sqlOn(() => up.server);
    const reply = await sql(await as('user-m'), 'lite', {
      op: 'get',
      sql: 'SELECT count(*) AS n FROM entries',
    });
    expect([reply.status, reply.error.code]).toEqual([400, 'BAD_SQL']);
  });

  it('posts the files of the own SQLite database alone; the service keeps them and each user file runs them', async () => {
    const sql = sqlOn(() => up.server);
    expect(await postSqliteMigrations(pkg, dir, target, log)).toEqual(['lite']);
    expect((await readdir(migrationDir(up.dataDir, 'notes'))).sort()).toEqual([NAME]);
    for (const user of ['user-m', 'user-n']) {
      const tables = (await sql(await as(user), 'lite', SCHEMA)).data as { name: string }[];
      expect(tables.map((table) => table.name)).toEqual(['entries']);
    }
  });

  it('the same files again change nothing; a changed file is refused, and the job stops with the reason', async () => {
    expect(await postSqliteMigrations(pkg, dir, target, log)).toEqual(['lite']);
    const other = await packageOf('CREATE TABLE entries (id INTEGER PRIMARY KEY);\n');
    await expect(
      postSqliteMigrations(await readManifest(other), other, target, log)
    ).rejects.toThrow(
      `database lite: POST /v1/migrate/lite answered 409 MIGRATION_CHANGED: ${NAME} was stored with other content or is gone`
    );
  });
});
