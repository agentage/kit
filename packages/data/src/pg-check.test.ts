import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { createPgDatabases } from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import { migrateOn, pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';

const live = livePg(6);
const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
let up: Awaited<ReturnType<typeof pgServer>> | undefined;
const server = () => (up as NonNullable<typeof up>).server;
const sql = sqlOn(server);
const NOTES = {
  name: '001-notes.sql',
  sql: 'create table notes (id serial primary key, body text)',
};
const ALL = { op: 'all' as const, sql: 'select owner, body from notes order by id' };
const insert = (body: string) => ({
  op: 'run',
  sql: 'insert into notes (body) values ($1)',
  params: [body],
});
const file = (n: number, text: string) => ({ name: `00${n}-f.sql`, sql: text });

const start = async (recheckMs?: number) => {
  up = await pgServer({ bare: true, recheckMs });
  return up;
};
afterEach(async () => {
  await up?.close();
  up = undefined;
});

// The owner login outside a migration: an extension that still holds its owner password.
const asOwner = async (url: string, text: string) => {
  const client = new pg.Client(url);
  await client.connect();
  await client.query(text).finally(() => client.end());
};
const LOOSEN = `drop policy agentage_owner on notes;
  create policy agentage_owner on notes as restrictive using (true);
  create function public.d() returns int language sql security definer as $f$ select 1 $f$`;

const twoUsers = async () => {
  expect((await migrateOn(server(), [NOTES])).status).toBe(200);
  expect((await sql(await as('user-a'), 'pg', insert('a1'))).status).toBe(200);
  expect((await sql(await as('user-b'), 'pg', insert('b1'))).status).toBe(200);
};

describe.runIf(live)('the one catalog check, over the routes', () => {
  it('the reviewer attack: a new process refuses a loosened rule and a definer function', async () => {
    const { fx, secrets } = await start();
    await twoUsers();
    await asOwner(fx.ownerUrl, LOOSEN);
    const fresh = createPgDatabases({ logins: fileLogins(secrets), log });
    const read = fresh.call({ service: 'notes', database: 'pg' }, 'user-a', 'read', ALL);
    await expect(read).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(read).rejects.not.toThrow(/notes|d\(\)/);
    await fresh.end();
  });

  it('a changed login resets the guard check: the next call checks the database again', async () => {
    const { fx, secrets } = await start();
    await twoUsers();
    await asOwner(fx.ownerUrl, LOOSEN);
    expect((await sql(await as('user-a'), 'pg', ALL)).status).toBe(200);
    await fx.sql(`alter role ${fx.app} password 'a2'`);
    writeFileSync(join(secrets, 'app', 'notes'), 'a2\n');
    await fx.sql(
      `select pg_terminate_backend(pid) from pg_stat_activity where usename = '${fx.app}'`
    );
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await sql(await as('user-a'), 'pg', ALL)).status);
    expect(codes.at(-1)).toBe(503);
  });

  it('a running process checks again after its interval and then refuses', async () => {
    const { fx } = await start(0);
    await twoUsers();
    await asOwner(fx.ownerUrl, LOOSEN);
    const reply = await sql(await as('user-a'), 'pg', ALL);
    expect([reply.status, reply.data]).toEqual([503, undefined]);
  });

  it('refuses a file that leaves a view, a rule, a trigger or a ledger row behind', async () => {
    await start();
    await twoUsers();
    const bad = [
      'create materialized view mv as select body from notes',
      'create view v as select body from notes',
      'create rule r as on update to notes do instead nothing',
      `create trigger tr before update on notes for each row
        execute function pg_catalog.suppress_redundant_updates_trigger()`,
      "insert into agentage.migrations (name, sha256) values ('009-x.sql', 'x')",
    ];
    for (const [i, text] of bad.entries()) {
      const reply = await migrateOn(server(), [NOTES, file(i + 2, text)]);
      expect([[400, 403].includes(reply.status), text]).toEqual([true, text]);
    }
    const ok = 'create view v2 with (security_invoker = true) as select body from notes';
    expect((await migrateOn(server(), [NOTES, file(2, ok)])).status).toBe(200);
    expect(
      (await sql(await as('user-b'), 'pg', { op: 'all', sql: 'select * from v2' })).data
    ).toEqual([{ body: 'b1' }]);
  });

  it('a session SET of one file does not reach the next file', async () => {
    await start();
    const files = [
      file(1, 'create table a1 (x int); set search_path = nowhere'),
      file(2, 'create table b1 (x int)'),
    ];
    expect((await migrateOn(server(), files)).status).toBe(200);
  });

  it('a partitioned table and its partitions get the rule', async () => {
    await start();
    const files = [
      file(1, 'create table p (k int, body text) partition by range (k)'),
      file(2, 'create table p1 partition of p for values from (0) to (10)'),
    ];
    expect((await migrateOn(server(), files)).status).toBe(200);
    const write = (body: string) => ({
      op: 'run',
      sql: 'insert into p values (1, $1)',
      params: [body],
    });
    expect((await sql(await as('user-a'), 'pg', write('a1'))).status).toBe(200);
    expect((await sql(await as('user-b'), 'pg', write('b1'))).status).toBe(200);
    for (const table of ['p', 'p1']) {
      const read = { op: 'all', sql: `select owner, body from ${table}` };
      expect((await sql(await as('user-a'), 'pg', read)).data).toEqual([
        { owner: 'user-a', body: 'a1' },
      ]);
    }
  });

  it('serves with pgcrypto already in public; refuses its functions owned by the owner role', async () => {
    const { fx } = await start();
    await fx.sql('drop extension pgcrypto; create extension pgcrypto with schema public');
    await twoUsers();
    expect((await sql(await as('user-a'), 'pg', ALL)).data).toEqual([
      { owner: 'user-a', body: 'a1' },
    ]);
    await fx.sql(`alter function public.hmac(bytea, bytea, text) owner to ${fx.owner}`);
    const fresh = createPgDatabases({ logins: fileLogins(up?.secrets ?? ''), log });
    const read = fresh.call({ service: 'notes', database: 'pg' }, 'user-a', 'read', ALL);
    await expect(read).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await fresh.end();
  });
});
