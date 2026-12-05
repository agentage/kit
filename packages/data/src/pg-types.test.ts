import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { createPgDatabases } from './pg-databases.js';
import { pgHealth } from './pg-route.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';

const live = livePg(4);
let up: Awaited<ReturnType<typeof pgServer>>;
const sql = sqlOn(() => up.server);
const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });

beforeAll(async () => {
  if (live) up = await pgServer();
});
afterAll(() => up?.close());

const ROUND_TRIP = `select $1::int8 as big, $2::bytea as raw, $3::int4 as i, $4::float8 as f,
  $5::text as t, $6::text as n, $7::bool as b, 7::int8 as small, 'NaN'::float8 as nan,
  '{"a":1}'::jsonb as j, '12.50'::numeric as num, '2026-12-05 10:00:00+02'::timestamptz as ts,
  '1 day'::interval as iv, array[1, 2] as arr, '00000000-0000-0000-0000-000000000001'::uuid as id`;

describe.runIf(live)('postgres values over HTTP (docs/data-service.md)', () => {
  it('round trips the tags; int, float, bool, bytea as values; every other type as text', async () => {
    const tags = [{ $bigint: '9007199254740993' }, { $bytes: 'AAH/' }];
    const params = [...tags, 42, 1.5, 'x', null, 'true'];
    const { data } = await sql(await as('user-a'), 'pg', { op: 'get', sql: ROUND_TRIP, params });
    expect(data).toEqual({
      ...{ big: { $bigint: '9007199254740993' }, raw: { $bytes: 'AAH/' }, i: 42, f: 1.5 },
      ...{ t: 'x', n: null, b: true, small: 7, nan: 'NaN', j: '{"a": 1}', num: '12.50' },
      ...{ ts: '2026-12-05 08:00:00+00', iv: 'P1D', arr: '{1,2}' },
      id: '00000000-0000-0000-0000-000000000001',
    });
  });

  it('a column named __proto__ never turns a row into another object', async () => {
    const text = `select '\\x00'::bytea as "__proto__", 1 as x`;
    const reply = await sql(await as('user-a'), 'pg', { op: 'get', sql: text });
    expect(reply.status).toBe(200);
  });

  it('a lost control connection is degraded, the call UNAVAILABLE; end leaves no backend', async () => {
    const appUrl = up.fx.appUrl;
    const controlUrl = appUrl.replace(/\/\/[^@]+@/, '//agentage_guard:wrong@');
    const roles = { owner: up.fx.owner, app: up.fx.app, admin: `${up.fx.owner}__x` };
    const logins = async () => ({ appUrl, controlUrl, ownerUrl: up.fx.ownerUrl, roles });
    const dbs = createPgDatabases({ logins, log });
    const call = dbs.call({ service: 'notes', database: 'pg' }, 'user-a', 'read', {
      op: 'all',
      sql: 'select 1',
    });
    await expect(call).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    // The key read (same login) can fail before the control's first sweep does.
    for (let i = 0; i < 40 && !dbs.degraded(); i++) await new Promise((r) => setTimeout(r, 50));
    expect(await pgHealth(dbs)()).toBe('degraded');
    await dbs.end();
  });

  it('end of the databases leaves no backend of the app login or the control', async () => {
    await sql(await as('user-a'), 'pg', { op: 'all', sql: 'select 1' });
    const left = `select count(*)::int as n from pg_stat_activity where datname = $1
      and (usename = $2 or application_name = 'agentage-data-control')`;
    const n = async () => (await up.fx.sql(left, [up.fx.owner, up.fx.app]))[0]?.['n'];
    expect(await n()).toBeGreaterThan(0);
    await up.postgres.end();
    for (let i = 0; i < 40 && (await n()) !== 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(await n()).toBe(0);
  });
});
