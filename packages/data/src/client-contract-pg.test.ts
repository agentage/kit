import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AuditRecord } from './audit.js';
import { cloudDatabases, runAsCaller } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as } from './test-support/sql-server.js';

// The real ctx.db() client on a postgres database of the real data app (spec 3.3, the postgres type rule).
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: { id: 'notes', parts: { api: true }, databases: { pg: { type: 'postgres' } } },
};
const live = livePg(2);
let up: Awaited<ReturnType<typeof pgServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
const bearers: Record<string, string> = {};
// Each admin call of the client leaves one record here (doors.ts).
const records: AuditRecord[] = [];
const asUser = <T>(sub: string, fn: () => Promise<T>) =>
  runAsCaller({ sub, scopes: ['notes:write'] }, fn, bearers[sub]);

beforeAll(async () => {
  if (!live) return;
  up = await pgServer({ admin: 'x', audit: { write: async (r) => void records.push(r) } });
  for (const sub of ['user-a', 'user-b']) bearers[sub] = await as(sub);
  const dir = await mkdtemp(join(tmpdir(), 'contract-pg-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  await writeFile(join(dir, 'key'), KEYS.notes.service);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  const made = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') });
  if (!made) throw new Error('no provider');
  provider = made;
});
afterAll(() => up?.close());

const ROUND_TRIP = `select $1::int8 as big, $2::bytea as raw, $3::int4 as i, $4::float8 as f,
  $5::text as t, $6::text as n, $7::bool as b, 7::int8 as small, '{"a":1}'::jsonb as j,
  '12.50'::numeric as num`;

describe.runIf(live)('the ctx.db() cloud client on postgres', () => {
  it('each value class round trips: int8 over 2^53 as bigint, bytea as bytes, the rest as text', async () => {
    const [big, raw] = [2n ** 53n + 1n, new Uint8Array([0, 1, 255])];
    const params = [big, raw, 42, 1.5, 'x', null, 'true'];
    const row = await asUser('user-a', () => provider('pg').get(ROUND_TRIP, params));
    expect(row).toEqual({
      ...{ big, raw, i: 42, f: 1.5, t: 'x', n: null, b: true, small: 7 },
      ...{ j: '{"a": 1}', num: '12.50' },
    });
  });

  it('one handle serves each user only the rows of the token in scope', async () => {
    const db = provider('pg');
    const put = (sub: string, body: string) =>
      asUser(sub, () => db.run('insert into notes (body) values ($1)', [body]));
    expect(await put('user-a', 'a1')).toEqual({ changes: 1, lastInsertRowid: 0 });
    await asUser('user-b', () =>
      db.batch([{ sql: 'insert into notes (body) values ($1)', params: ['b1'] }])
    );
    const mine = (sub: string) => asUser(sub, () => db.all('select body from notes order by id'));
    expect(await mine('user-a')).toEqual([{ body: 'a1' }]);
    expect(await mine('user-b')).toEqual([{ body: 'b1' }]);
    await expect(db.all('select 1')).rejects.toMatchObject({ code: 'NO_CALLER' });
  });

  it('admin(reason, { user }) runs as the admin login: the rows of the named user, and a record', async () => {
    const boss = await as('admin-1', 'admin');
    const asAdmin = <T>(fn: () => Promise<T>) =>
      runAsCaller({ sub: 'admin-1', scopes: ['notes:admin'] }, fn, boss);
    const door = provider('pg').admin('ticket 1', { user: 'user-b' });
    const of = 'select body from notes where owner = $1 order by id';
    expect(await asAdmin(() => door.all(of, ['user-b']))).toEqual([{ body: 'b1' }]);
    expect(await asAdmin(() => door.all(of, ['user-a']))).toEqual([{ body: 'a1' }]);
    expect(records.map((r) => [r.type, r.adminSub, r.targetUser, r.reason, r.op])).toEqual([
      ['postgres', 'admin-1', 'user-b', 'ticket 1', 'all'],
      ['postgres', 'admin-1', 'user-b', 'ticket 1', 'all'],
    ]);
  });
});
