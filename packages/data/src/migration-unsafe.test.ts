import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import {
  as,
  migrateOn,
  migrationDir,
  SQLITE_TESTS,
  sqlOn,
  sqlServer,
} from './test-support/sql-server.js';

let [server, dataDir, stop] = [{} as TestServer, '', async () => {}];
const sql = sqlOn(() => server);
const migrate = migrateOn(() => server);
const ONE = { name: '001-t1.sql', sql: 'CREATE TABLE t1 (id INTEGER PRIMARY KEY);' };
const code = (r: { status: number; error: { code: string } }) => [r.status, r.error.code];

beforeAll(async () => {
  const up = await sqlServer();
  [server, dataDir, stop] = [up.server, up.dataDir, up.close];
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('a stored folder that is not safe to read', () => {
  it('answers 503 UNAVAILABLE for a FIFO in it, on the migrate route and on the SQL route', async () => {
    expect((await migrate('lite', { files: [ONE] })).status).toBe(200);
    execFileSync('mkfifo', [join(migrationDir(dataDir, 'notes'), '002-fifo.sql')]);
    const call = { op: 'all', sql: 'SELECT 1' };
    expect(code(await sql(await as('user-1'), 'lite', call))).toEqual([503, 'UNAVAILABLE']);
    expect(code(await migrate('lite', { files: [ONE] }))).toEqual([503, 'UNAVAILABLE']);
  });

  it('answers 503 for a symlinked folder in the path on the SQL route, as on the migrate route', async () => {
    const victim = join(dataDir, 'victim');
    mkdirSync(victim);
    const link = migrationDir(dataDir, 'notes');
    renameSync(link, `${link}-real`);
    symlinkSync(victim, link);
    const call = { op: 'all', sql: 'SELECT 1' };
    expect(code(await sql(await as('user-2'), 'lite', call))).toEqual([503, 'UNAVAILABLE']);
  });
});
