import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateHost } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';

// The real migrate job (the entry `main.js migrate` of the extension image) against the real data app on a real
// postgres (spec 8.4): the job posts the files of the own postgres database, the service runs them as the owner
// role, and each user sees the rows of that user only.
const live = livePg(2);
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
      pshared: { type: 'postgres', global: true },
    },
  },
};
const NAME = '001-notes.sql';
const NOTES = 'create table notes (id serial primary key, body text);\n';
const LINE = '{"postgres":["pg"],"sqlite":[]}\n';

let up: Awaited<ReturnType<typeof pgServer>>;
let dir: string;
let env: Record<string, string>;

// A package as the migrate job sees it: a file for each of three databases in the folder of postgres. Only the own
// postgres one is a postgres set to run; the global one is not served, and the sqlite one is another set.
const packageOf = async (sql: string) => {
  const at = await mkdtemp(join(tmpdir(), 'contract-migrate-pg-'));
  await writeFile(join(at, 'package.json'), JSON.stringify(MANIFEST));
  for (const name of ['lite', 'pg', 'pshared']) {
    await mkdir(join(at, 'migrations', 'postgres', name), { recursive: true });
    await writeFile(
      join(at, 'migrations', 'postgres', name, NAME),
      name === 'pg' ? sql : 'CREATE TABLE x (y integer);\n'
    );
  }
  return at;
};

beforeAll(async () => {
  if (!live) return;
  up = await pgServer({ bare: true });
  dir = await packageOf(NOTES);
  const keyFile = join(dir, 'migrate-key');
  await writeFile(keyFile, KEYS.notes.migrate);
  env = {
    AGENTAGE_EXTENSION_DIR: dir,
    AGENTAGE_DATA_URL: up.server.url,
    AGENTAGE_DATA_MIGRATE_KEY_FILE: keyFile,
  };
});
afterAll(() => up?.close());

// One run of the job with the data names and no store; its summary lines.
const job = async () => {
  const lines: string[] = [];
  await migrateHost(env, (line) => void lines.push(line));
  return lines;
};

describe.runIf(live)('the migrate job of a package against the real data service, postgres', () => {
  it('posts the files of the own postgres database alone; the service runs them and each user sees own rows', async () => {
    expect(await job()).toEqual([LINE]);
    const sql = sqlOn(() => up.server);
    const [a, b] = [await as('user-a'), await as('user-b')];
    const insert = (body: string) => ({
      op: 'run',
      sql: 'insert into notes (body) values ($1)',
      params: [body],
    });
    expect((await sql(a, 'pg', insert('a1'))).data).toEqual({ changes: 1 });
    expect((await sql(b, 'pg', insert('b1'))).data).toEqual({ changes: 1 });
    const ALL = { op: 'all', sql: 'select owner, body from notes order by id' };
    expect((await sql(a, 'pg', ALL)).data).toEqual([{ owner: 'user-a', body: 'a1' }]);
    expect((await sql(b, 'pg', ALL)).data).toEqual([{ owner: 'user-b', body: 'b1' }]);
  });

  it('the same set again runs nothing; a changed file is a conflict that stops the job', async () => {
    expect(await job()).toEqual([LINE]);
    await writeFile(join(dir, 'migrations', 'postgres', 'pg', NAME), `${NOTES}-- an edit\n`);
    await expect(job()).rejects.toThrow('database pg: POST /v1/migrate/pg answered 409 CONFLICT');
  });
});
