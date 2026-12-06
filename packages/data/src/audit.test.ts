import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { AUDIT_TABLE_SQL, type AuditRecord, pgAudit, writeAudit } from './audit.js';
import { livePg } from './test-support/postgres.js';

const PG_URL = process.env['DATA_PG_URL'] ?? '';
const log = createLog({ extension: 'data', part: 'api', version: '0.1.0' });
const RECORD: AuditRecord = {
  ...{ at: new Date(), apphost: 'test', extension: 'notes', database: 'lite', type: 'sqlite' },
  ...{ adminSub: 'admin-1', jti: 'xt_0', reason: 'r', targetUser: 'user-2', op: 'all' },
  ...{ route: 'POST /v1/db/lite/sql', agcid: 'a' },
};

const urlOf = (database: string, login?: [string, string]) => {
  const url = new URL(PG_URL);
  url.pathname = `/${database}`;
  if (login) [url.username, url.password] = login;
  return url.toString();
};
const run = async (url: string, sql: string[]) => {
  const client = new pg.Client(url);
  await client.connect();
  try {
    return await Promise.all(sql.map((s) => client.query(s)));
  } finally {
    await client.end();
  }
};
const fileOf = (url: string, line = true) => {
  const path = join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit');
  writeFileSync(path, line ? `${url}\n` : url);
  return path;
};

describe.runIf(livePg(1))('the postgres audit store', () => {
  it('the writer adds one row, cannot read or delete it; a dead store is NO_AUDIT', async () => {
    const [id, admin] = [randomBytes(4).toString('hex'), urlOf('postgres')];
    const [db, writer] = [`audit_${id}`, `audit_writer_${id}`];
    try {
      await run(admin, [`CREATE DATABASE ${db}`, `CREATE ROLE ${writer} LOGIN PASSWORD 'w'`]);
      await run(urlOf(db), [AUDIT_TABLE_SQL, `GRANT INSERT ON audit TO ${writer}`]);
      const url = urlOf(db, [writer, 'w']);
      await writeAudit(pgAudit(fileOf(url), log), RECORD);
      const [read] = await run(urlOf(db), ['SELECT admin_sub, target_user FROM audit']);
      expect(read?.rows).toEqual([{ admin_sub: 'admin-1', target_user: 'user-2' }]);
      for (const sql of ['SELECT * FROM audit', 'DELETE FROM audit', 'TRUNCATE audit'])
        await expect(run(url, [sql])).rejects.toThrow(/permission denied/);
      const dead = pgAudit(fileOf(urlOf(db, [writer, 'wrong'])), log);
      await expect(writeAudit(dead, RECORD)).rejects.toThrow(/^NO_AUDIT/);
    } finally {
      await run(admin, [`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`]);
      await run(admin, [`DROP ROLE IF EXISTS ${writer}`]);
    }
  });

  it('an empty or blank audit file is NO_AUDIT before any connection', async () => {
    for (const text of ['', '  \n\t\n'])
      await expect(writeAudit(pgAudit(fileOf(text, false), log), RECORD)).rejects.toThrow(
        /^NO_AUDIT/
      );
  });
});
