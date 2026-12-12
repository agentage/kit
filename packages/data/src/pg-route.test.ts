import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AuditRecord } from './audit.js';
import { KEYS } from './test-support/fixture.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, seed, SQLITE_TESTS, sqlOn } from './test-support/sql-server.js';

const live = livePg(6);
const records: AuditRecord[] = [];
const audit = { write: async (r: AuditRecord) => void records.push(r) };
let up: Awaited<ReturnType<typeof pgServer>>;
const sql = sqlOn(() => up.server);
const INSERT = 'insert into notes (body) values ($1)';
const insert = (body: string) => ({ op: 'run', sql: INSERT, params: [body] });
const ALL = { op: 'all', sql: 'select body from notes order by id' };
const count = async () => (await up.fx.sql('select count(*)::int as n from notes'))[0]?.['n'];

beforeAll(async () => {
  if (live) up = await pgServer({ max: 2, audit, admin: 'x' });
});
afterAll(() => up?.close());

describe.runIf(live)('POST /v1/db/:name/sql on postgres', () => {
  it('D13: two users with the same key see and change only their own rows', async () => {
    const [a, b] = [await as('user-a'), await as('user-b')];
    for (const body of ['a1', 'a2']) expect((await sql(a, 'pg', insert(body))).status).toBe(200);
    expect((await sql(b, 'pg', insert('b1'))).data).toEqual({ changes: 1 });
    expect((await sql(a, 'pg', ALL)).data).toEqual([{ body: 'a1' }, { body: 'a2' }]);
    const raw = await sql(b, 'pg', { op: 'all', sql: 'select owner, body from notes' });
    expect(raw.data).toEqual([{ owner: 'user-b', body: 'b1' }]);
    const wipe = { op: 'run', sql: "update notes set body = 'x'" };
    expect((await sql(b, 'pg', wipe)).data).toEqual({ changes: 1 });
    const steal = { op: 'run', sql: "update notes set owner = 'user-b'" };
    expect((await sql(a, 'pg', steal)).error.code).toBe('NOT_ALLOWED');
    expect((await sql(a, 'pg', ALL)).data).toEqual([{ body: 'a1' }, { body: 'a2' }]);
  });

  it('a user that is being deleted gets UNAVAILABLE, and the other users still run', async () => {
    const [a, b] = [await as('user-a'), await as('user-b')];
    await up.deleting.close('user-a');
    expect(await sql(a, 'pg', ALL)).toMatchObject({
      status: 503,
      error: {
        code: 'UNAVAILABLE',
        message:
          'the data of user user-a is not available during an operator command; try again later',
      },
    });
    expect((await sql(b, 'pg', ALL)).status).toBe(200);
    up.deleting.release('user-a');
    expect((await sql(a, 'pg', ALL)).status).toBe(200);
  });

  it('a read token cannot write: run is 403, a write in all is READ_ONLY', async () => {
    const [read, before] = [await as('user-a', 'read'), await count()];
    expect((await sql(read, 'pg', insert('r'))).status).toBe(403);
    const sneak = { op: 'all', sql: "insert into notes (body) values ('r') returning id" };
    expect((await sql(read, 'pg', sneak)).error.code).toBe('READ_ONLY');
    expect((await sql(read, 'pg', ALL)).status).toBe(200);
    expect(await count()).toBe(before);
  });

  it('a hidden statement, DO, EXPLAIN and two statements are refused; nothing runs', async () => {
    const [a, before] = [await as('user-a'), await count()];
    const texts = [
      '--\rdo $$ begin delete from notes; end $$ /*\nselect */',
      "--\ralter role current_user set work_mem = '1MB' /*\nselect */",
      'do $$ begin delete from notes; end $$',
      'explain select * from notes',
      'select 1; delete from notes',
      'delete from notes; select 1',
      'commit',
    ];
    for (const text of texts) {
      const { status } = await sql(a, 'pg', { op: 'all', sql: text });
      expect([400, 403]).toContain(status);
    }
    expect(await count()).toBe(before);
  });

  it('caps the reply: over 10 000 rows is TOO_LARGE; past the pool is BUSY', async () => {
    const a = await as('user-a');
    const many = { op: 'all', sql: 'select g from generate_series(1, 10001) g' };
    expect((await sql(a, 'pg', many)).error.code).toBe('TOO_LARGE');
    const slow = { op: 'get', sql: 'select pg_sleep(0.5)::text as s' };
    const codes = await Promise.all([1, 2, 3].map(async () => (await sql(a, 'pg', slow)).status));
    expect(codes.sort()).toEqual([200, 200, 429]);
  });

  it('global, a second postgres name, a used and an unknown name are UNDECLARED; doors shut; health ok', async () => {
    const tasks = await as('user-a', 'write', 'tasks');
    for (const name of ['gpg', 'pg2'])
      expect((await sql(tasks, name, ALL, {}, KEYS.tasks)).error.code).toBe('UNDECLARED');
    for (const name of ['notes.pg', 'nope', 'constructor'])
      expect((await sql(await as('user-a'), name, ALL)).error.code).toBe('UNDECLARED');
    const door = { 'x-agentage-for-user': 'user-b' };
    expect((await sql(await as('user-a'), 'pg', ALL, door)).status).toBe(403);
    const health = (await (await up.server.fetch('/health')).json()) as { data: unknown };
    expect(health.data).toMatchObject({ status: 'ok', checks: { postgres: 'ok' } });
  });

  it('the admin door: a record for each call, then the call as the admin login of the named user', async () => {
    const boss = await as('admin-1', 'admin');
    const door = { 'x-agentage-admin-reason': 'ticket 1', 'x-agentage-admin-user': 'user-a' };
    const of = {
      op: 'all',
      sql: 'select owner, body from notes where owner = $1 order by id',
      params: ['user-a'],
    };
    // D13 left two rows of user-a and one of user-b. The admin login reaches both users: the SQL of the
    // extension names the user, and the record names it too.
    expect((await sql(boss, 'pg', of, door)).data).toEqual([
      { owner: 'user-a', body: 'a1' },
      { owner: 'user-a', body: 'a2' },
    ]);
    const fix = {
      op: 'run',
      sql: "update notes set body = 'b1' where owner = $1",
      params: ['user-b'],
    };
    expect((await sql(boss, 'pg', fix, door)).data).toEqual({ changes: 1 });
    expect((await sql(boss, 'pg', ALL, door)).data).toEqual([
      { body: 'a1' },
      { body: 'a2' },
      { body: 'b1' },
    ]);
    const fields = (r: AuditRecord) => [
      r.type,
      r.extension,
      r.database,
      r.op,
      r.adminSub,
      r.targetUser,
      r.reason,
      r.route,
    ];
    expect(records.map(fields)).toEqual([
      ['postgres', 'notes', 'pg', 'all', 'admin-1', 'user-a', 'ticket 1', 'POST /v1/db/pg/sql'],
      ['postgres', 'notes', 'pg', 'run', 'admin-1', 'user-a', 'ticket 1', 'POST /v1/db/pg/sql'],
      ['postgres', 'notes', 'pg', 'all', 'admin-1', 'user-a', 'ticket 1', 'POST /v1/db/pg/sql'],
    ]);
    // A user token on the admin door is still 403, with no record.
    const before = records.length;
    expect((await sql(await as('user-a'), 'pg', ALL, door)).status).toBe(403);
    expect(records).toHaveLength(before);
  });

  it('D8 on postgres: the system door runs as the app login for that sub, under the row rule', async () => {
    const door = { 'x-agentage-for-user': 'user-b' };
    const raw = { op: 'all', sql: 'select owner, body from notes order by id' };
    expect((await sql('', 'pg', raw, door)).data).toEqual([{ owner: 'user-b', body: 'b1' }]);
    expect((await sql('', 'pg', insert('b2'), door)).data).toEqual({ changes: 1 });
    expect((await sql(await as('user-a'), 'pg', ALL)).data).toEqual([
      { body: 'a1' },
      { body: 'a2' },
    ]);
    const steal = { op: 'run', sql: "update notes set owner = 'user-a'" };
    expect((await sql('', 'pg', steal, door)).error.code).toBe('NOT_ALLOWED');
    expect((await sql('', 'pg', ALL, door)).data).toEqual([{ body: 'b1' }, { body: 'b2' }]);
    // Another extension with the grant cannot name this database: it is not its own.
    const tasks = await sql('', 'pg', ALL, { 'x-agentage-for-user': 'user-a' }, KEYS.tasks);
    expect(tasks.error.code).toBe('UNDECLARED');
  });

  it('a call with no token on a global postgres database is 401, not a door', async () => {
    expect((await sql('', 'gpg', ALL, {}, KEYS.tasks)).status).toBe(401);
  });

  it.runIf(SQLITE_TESTS)('a sqlite database of the same extension still works', async () => {
    seed(up.dataDir, 'user-a');
    const lite = { op: 'all', sql: 'SELECT body FROM t' };
    expect((await sql(await as('user-a'), 'lite', lite)).data).toEqual([]);
  });
});
