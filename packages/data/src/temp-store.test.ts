import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { withTempWatch } from './test-support/temp-files.js';
import {
  as,
  migrateOn,
  migrationDir,
  seed,
  SQLITE_TESTS,
  sqlOn,
  sqlServer,
} from './test-support/sql-server.js';

let [server, dataDir, stop] = [{} as TestServer, '', async () => {}];
const sql = sqlOn(() => server);
const migrate = migrateOn(() => server);
const BIG = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c LIMIT 1500)';
const TEMP_TABLE = `CREATE TEMP TABLE big AS ${BIG} SELECT randomblob(1000000) AS b FROM c;`;
const SMALL = 1024 * 1024;

beforeAll(async () => {
  const up = await sqlServer({ pool: { callMs: 10_000 } });
  [server, dataDir, stop] = [up.server, up.dataDir, up.close];
  seed(dataDir, 'user-1');
});
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('temp files of SQLite stay in memory', () => {
  it('a 1.5 GB temp table in a migration validation writes no file and fails cleanly', async () => {
    const files = [{ name: '001-a.sql', sql: TEMP_TABLE }];
    const [out, biggest] = await withTempWatch(migrate('lite', { files }));
    expect([out.status, out.error.code]).toEqual([413, 'TOO_LARGE']);
    expect(biggest).toBeLessThan(SMALL);
  });

  it('a big ORDER BY in a normal call writes no sorter file and ends with TOO_LARGE', async () => {
    const text = `${BIG} SELECT randomblob(1000000) AS b FROM c ORDER BY b`;
    const call = sql(await as('user-1', 'read'), 'lite', { op: 'all', sql: text });
    const [out, biggest] = await withTempWatch(call);
    expect([out.status, out.error.code]).toEqual([413, 'TOO_LARGE']);
    expect(biggest).toBeLessThan(SMALL);
  });

  it('neither a user call nor a migration can change temp_store or its folder', async () => {
    for (const pragma of ['temp_store = FILE', 'temp_store_directory = "/tmp"']) {
      for (const verb of ['read', 'write'])
        expect(
          (await sql(await as('user-1', verb), 'lite', { op: 'all', sql: `PRAGMA ${pragma}` }))
            .status
        ).toBe(403);
    }
    const files = [{ name: '001-a.sql', sql: 'PRAGMA temp_store = FILE;' }];
    const refused = await migrate('lite', { files });
    expect(refused.status).toBeGreaterThan(399);
    expect(refused.error.message).toMatch(/not authorized|authorization denied/);
  });

  it('the same temp table in a stored migration, at the open of a user, writes no file', async () => {
    const dir = migrationDir(dataDir, 'notes', 'lite');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(`${dir}/001-a.sql`, TEMP_TABLE);
    const call = sql(await as('user-9'), 'lite', { op: 'all', sql: 'SELECT 1' });
    const [out, biggest] = await withTempWatch(call);
    expect(out.status).toBeGreaterThan(399);
    expect(biggest).toBeLessThan(SMALL);
  });
});
