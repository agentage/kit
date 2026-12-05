import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { fileLogins } from './pg-logins.js';
import { installGuard } from './postgres/guard-install.js';
import { migratePg } from './postgres/migrate.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';

const live = livePg(3);
const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
let up: Awaited<ReturnType<typeof pgServer>>;
const sql = sqlOn(() => up.server);
const login = () => fileLogins(up.secrets)('notes');
const ONE = { op: 'get', sql: 'select 1 as one' };

beforeAll(async () => {
  if (live) up = await pgServer({ bare: true });
});
afterAll(() => up?.close());

describe.runIf(live)('the guard install and the owner login', () => {
  it('installs on a bare database; refuses with no lockdown or a table not under the rule', async () => {
    const { controlUrl, roles } = await login();
    await installGuard(controlUrl, roles, log);
    expect(
      (await up.fx.sql("select count(*)::int as n from pg_proc where proname = 'caller'"))[0]
    ).toEqual({ n: 1 });
    await up.fx.sql('grant usage on language plpgsql to public');
    await expect(installGuard(controlUrl, roles, log)).rejects.toThrow(/DATA_RULES/);
    await up.fx.sql('revoke usage on language plpgsql from public');
    await up.fx.sql(
      `create table public.raw (x int); alter table public.raw owner to ${up.fx.owner}`
    );
    await expect(installGuard(controlUrl, roles, log)).rejects.toThrow(/DATA_RULES/);
    expect((await sql(await as('user-a'), 'pg', ONE)).status).toBe(503);
    await up.fx.sql('drop table public.raw');
  });

  it('a file that lifts its own time limits still ends at the limit', async () => {
    const slow = {
      name: '001-slow.sql',
      sql: 'set statement_timeout = 0; set transaction_timeout = 0; select pg_sleep(5)',
    };
    await expect(migratePg(await login(), [slow], 1_000)).rejects.toThrow(/timeout|cancel/i);
  });

  it('a file that sets both caps to 0 does not lift them from the service statements', async () => {
    await up.fx.sql(
      `create table public.held (x int); alter table public.held owner to ${up.fx.owner}`
    );
    const holder = new pg.Client(up.fx.ownerUrl);
    await holder.connect();
    await holder.query('begin; lock table public.held in access exclusive mode');
    const lift = {
      name: '002-lift.sql',
      sql: 'set local statement_timeout = 0; set local lock_timeout = 0',
    };
    try {
      await expect(migratePg(await login(), [lift], 1_000)).rejects.toThrow(/statement timeout/i);
    } finally {
      await holder.end();
      await up.fx.sql('drop table public.held');
    }
  });

  it('a second run while a session holds the advisory lock answers BUSY', async () => {
    const { controlUrl } = await login();
    const holder = new pg.Client(controlUrl);
    await holder.connect();
    await holder.query('select pg_catalog.pg_advisory_lock(7102)');
    try {
      const files = [{ name: '003-x.sql', sql: 'select 1' }];
      await expect(migratePg(await login(), files, 1_000)).rejects.toMatchObject({ code: 'BUSY' });
    } finally {
      await holder.end();
    }
  });

  it('a rotated app password needs no restart: the next calls use the new secret', async () => {
    await new Promise((done) => setTimeout(done, 5_100));
    const a = await as('user-a');
    expect((await sql(a, 'pg', ONE)).status).toBe(200);
    await up.fx.sql(`alter role ${up.fx.app} password 'a2'`);
    writeFileSync(join(up.secrets, 'app', 'notes'), 'a2\n');
    await up.fx.sql(
      `select pg_terminate_backend(pid) from pg_stat_activity where usename = '${up.fx.app}'`
    );
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await sql(a, 'pg', ONE)).status);
    expect(codes.at(-1)).toBe(200);
  });
});
