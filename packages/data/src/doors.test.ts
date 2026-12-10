import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLog, type TestServer } from '@agentage/extension/internal';
import { type AuditRecord } from './audit.js';
import { KEYS } from './test-support/fixture.js';
import { as, migrateOn, seed, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

let [server, dataDir, stop] = [{} as TestServer, '', async () => {}];
const records: AuditRecord[] = [];
let auditUp = true;
const audit = {
  write: async (r: AuditRecord) => {
    if (!auditUp) throw new Error('audit store down');
    records.push(r);
  },
};
const lines: string[] = [];
const sql = sqlOn(() => server);
const ALL = { op: 'all', sql: 'SELECT body FROM t' };
const admin = (user: string, reason = 'support ticket 42') => ({
  'x-agentage-admin-reason': reason,
  'x-agentage-admin-user': user,
});

beforeAll(async () => {
  const up = await sqlServer({
    audit,
    log: createLog({ extension: 'data', part: 'api', version: '0.1.0' }, (l) => void lines.push(l)),
  });
  [server, dataDir, stop] = [up.server, up.dataDir, up.close];
});
beforeEach(() => void ((records.length = 0), (lines.length = 0), (auditUp = true)));
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('the system and admin doors on sqlite', () => {
  it('system: no token reaches only _global of its own extension, never a user', async () => {
    const files = [{ name: '001-g.sql', sql: 'CREATE TABLE g (v TEXT);' }];
    expect((await migrateOn(() => server)('glob', { files })).status).toBe(200);
    const put = { op: 'run', sql: 'INSERT INTO g (v) VALUES (?)', params: ['x'] };
    expect((await sql('', 'glob', put)).data).toMatchObject({ changes: 1 });
    expect((await sql('', 'glob', { op: 'all', sql: 'SELECT v FROM g' })).data).toEqual([
      { v: 'x' },
    ]);
    expect(existsSync(join(dataDir, '_global', 'notes', 'sqlite', 'glob', 'db.sqlite'))).toBe(true);
    expect((await sql('', 'lite', ALL)).status).toBe(401);
    expect((await sql('', 'glob', ALL, { 'x-agentage-for-user': 'user-1' })).status).toBe(403);
    expect((await sql('', 'lite', ALL, {}, KEYS.tasks)).status).toBe(401);
    expect((await sql(await as('user-1'), 'glob', ALL)).error.code).toBe('UNDECLARED');
    expect(readdirSync(dataDir).filter((d) => !d.startsWith('_'))).toEqual([]);
  });

  it('a user token cannot use the admin door; a bad target is 403 and writes no record', async () => {
    expect((await sql(await as('user-1'), 'lite', ALL, admin('user-2'))).status).toBe(403);
    const boss = await as('admin-1', 'admin');
    for (const user of ['_global', '..', '', '../user-2', 'a/b', 'admin-1', 'user-2, user-3'])
      expect((await sql(boss, 'lite', ALL, admin(user))).status).toBe(403);
    for (const reason of ['', 'x'.repeat(201), 'tab\there'])
      expect((await sql(boss, 'lite', ALL, admin('user-2', reason))).status).toBe(403);
    expect((await sql(boss, 'lite', ALL, { 'x-agentage-admin-reason': 'r' })).status).toBe(403);
    expect(records).toEqual([]);
    expect(readdirSync(dataDir).filter((d) => !d.startsWith('_'))).toEqual([]);
  });

  it('an admin call with the audit store down fails and touches nothing', async () => {
    auditUp = false;
    const res = await sql(await as('admin-1', 'admin'), 'lite', ALL, admin('user-9'));
    expect([res.status, res.error.message]).toEqual([503, expect.stringMatching(/^NO_AUDIT/)]);
    expect(existsSync(join(dataDir, 'user-9'))).toBe(false);
  });

  it('an admin call writes one record, then reads the rows of the named user', async () => {
    seed(dataDir, 'user-2');
    const put = { op: 'run', sql: 'INSERT INTO t (body) VALUES (?)', params: ['mine'] };
    await sql(await as('user-2'), 'lite', put);
    const res = await sql(await as('admin-1', 'admin'), 'lite', ALL, admin('user-2'));
    expect(res.data).toEqual([{ body: 'mine' }]);
    expect(records).toEqual([
      expect.objectContaining({
        ...{ apphost: 'test', extension: 'notes', database: 'lite', type: 'sqlite', op: 'all' },
        ...{ adminSub: 'admin-1', targetUser: 'user-2', reason: 'support ticket 42' },
        route: 'POST /v1/db/lite/sql',
        jti: expect.stringMatching(/^xt_/),
        agcid: expect.any(String),
      }),
    ]);
    expect(JSON.stringify(records)).not.toMatch(/SELECT|mine/);
    const rows = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    const line = rows.find((l) => l['msg'] === 'data.admin');
    const fields = { adminSub: 'admin-1', targetUser: 'user-2', op: 'all', database: 'lite' };
    expect(line).toMatchObject({ fields });
    expect(JSON.stringify(line)).not.toContain('support ticket');
  });

  it('no name of the sql, migrate or git routes reaches the audit store', async () => {
    const boss = await as('admin-1', 'admin');
    for (const name of ['agentage_audit', 'agentage-audit', 'audit'])
      expect((await sql(boss, name, ALL)).status).toBeGreaterThanOrEqual(400);
    const files = [{ name: '001-a.sql', sql: 'CREATE TABLE a (v TEXT);' }];
    expect((await migrateOn(() => server)('agentage-audit', { files })).status).toBe(404);
    const git = await server.fetch('/v1/git/agentage-audit', {
      headers: { 'x-agentage-service': KEYS.notes.service, authorization: boss },
    });
    expect(git.status).toBe(404);
    // The admin door on git takes a database of data.json only: a name of the audit store is 404.
    const door = {
      ...admin('user-2'),
      'x-agentage-service': KEYS.notes.service,
      authorization: boss,
    };
    const named = await server.fetch(
      '/v1/git/agentage-audit/repo.git/info/refs?service=git-upload-pack',
      {
        headers: door,
      }
    );
    expect(named.status).toBe(404);
    const attach = { op: 'run', sql: "ATTACH DATABASE '/tmp/agentage_audit' AS a" };
    expect((await sql('', 'glob', attach)).status).toBe(403);
    expect(records).toEqual([]);
  });
});
