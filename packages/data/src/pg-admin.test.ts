import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog, type DbCall } from '@agentage/extension/internal';
import { createPgDatabases } from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import { pgSecrets } from './test-support/pg-server.js';
import { livePg, pgFixture, type PgFixture } from './test-support/postgres.js';

const live = livePg(3);
let fx: PgFixture;
beforeAll(async () => {
  if (live) fx = await pgFixture(5);
});
afterAll(async () => {
  await fx?.drop();
});

const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
const insert = (body: string): DbCall => ({
  op: 'run',
  sql: 'insert into notes (body) values ($1)',
  params: [body],
});
const ALL: DbCall = { op: 'all', sql: 'select owner, body from notes order by id' };
const rows = async () => fx.sql('select owner, body from notes order by id');

describe.runIf(live)('the admin door on postgres', () => {
  it('runs as the admin login: the rows of every user, which the user door never shows', async () => {
    const postgres = createPgDatabases({ logins: fileLogins(pgSecrets(fx.ownerUrl, 'x')), log });
    // The secret files name the service notes; its database is the one of the fixture.
    const t = { service: 'notes', database: 'pg' };
    try {
      await postgres.call(t, 'user-a', 'write', insert('a1'));
      await postgres.call(t, 'user-b', 'write', insert('b1'));
      expect(await postgres.call(t, 'user-a', 'read', ALL)).toEqual([
        { owner: 'user-a', body: 'a1' },
      ]);
      expect(await postgres.adminCall(t, 'user-a', ALL)).toEqual([
        { owner: 'user-a', body: 'a1' },
        { owner: 'user-b', body: 'b1' },
      ]);
      const erase: DbCall = {
        op: 'run',
        sql: 'delete from notes where owner = $1',
        params: ['user-a'],
      };
      expect(await postgres.adminCall(t, 'user-a', erase)).toMatchObject({ changes: 1 });
      expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    } finally {
      await postgres.end();
    }
  });

  it('lets two admin calls run at a time: the third is BUSY, and a user call still passes', async () => {
    const postgres = createPgDatabases({ logins: fileLogins(pgSecrets(fx.ownerUrl, 'x')), log });
    const t = { service: 'notes', database: 'pg' };
    const slow: DbCall = { op: 'get', sql: 'select pg_sleep(0.3)::text as s' };
    const one = () =>
      postgres.adminCall(t, 'user-a', slow).then(
        () => 'ok',
        (err: { code: string }) => err.code
      );
    const user = () => postgres.call(t, 'user-b', 'read', { op: 'get', sql: 'select 1 as n' });
    try {
      const [admin, mine] = await Promise.all([Promise.all([one(), one(), one()]), user()]);
      expect(admin.sort()).toEqual(['BUSY', 'ok', 'ok']);
      expect(mine).toEqual({ n: 1 });
    } finally {
      await postgres.end();
    }
  });

  it('with no admin password mounted the door is UNAVAILABLE: it never takes the app login', async () => {
    const postgres = createPgDatabases({ logins: fileLogins(pgSecrets(fx.ownerUrl)), log });
    try {
      await expect(
        postgres.adminCall({ service: 'notes', database: 'pg' }, 'user-b', ALL)
      ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    } finally {
      await postgres.end();
    }
  });
});
