import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordedLog } from '../test-support/http.js';
import { tempPackage } from '../test-support/packages.js';
import { migrate } from './migrations.js';
import { OWN_TABLE_SQL, ownedStore } from './owned-store.js';
import { createTestStore, type TestStore } from './test-store.js';

const NOTES = `create table notes (id serial primary key, owner_sub text not null, body text);
select agentage_own_table('notes');
select agentage_own_table('notes');
insert into notes (owner_sub, body) values ('usr_a', 'A1'), ('usr_b', 'B1');`;

let store: TestStore;
beforeAll(async () => {
  const dir = await tempPackage({ 'migrations/001-notes.sql': NOTES });
  store = createTestStore((s) => migrate(s, dir, recordedLog().log));
  await store.query('select 1');
});
afterAll(() => store.close());

const bodies = async (sub: string) =>
  (await ownedStore(store, sub).query<{ body: string }>('select body from notes order by id')).rows;

const refused = (sub: string, text: string, params?: unknown[]) =>
  ownedStore(store, sub)
    .query(text, params)
    .then(
      () => 'ran',
      (err: unknown) => (err as Error).message
    );

const unbound = async () =>
  (await store.query("select current_user as role, current_setting('agentage.owner', true) as o"))
    .rows[0];

describe('ownedStore on PGlite', () => {
  it('a query with no where clause gets the rows of its owner only', async () => {
    expect(await bodies('usr_a')).toEqual([{ body: 'A1' }]);
    expect(await bodies('usr_b')).toEqual([{ body: 'B1' }]);
  });

  it('an empty owner gets no row and cannot write', async () => {
    expect(await bodies('')).toEqual([]);
    expect(await refused('', "insert into notes (owner_sub, body) values ('', 'x')")).toMatch(
      /row-level security/
    );
  });

  it('a new row gets its owner; a row for another owner is refused on insert and update', async () => {
    await ownedStore(store, 'usr_a').query("insert into notes (body) values ('A2')");
    expect(await bodies('usr_a')).toEqual([{ body: 'A1' }, { body: 'A2' }]);
    const other = "insert into notes (owner_sub, body) values ('usr_b', 'forged')";
    expect(await refused('usr_a', other)).toMatch(/row-level security/);
    const moved = "update notes set owner_sub = 'usr_b' where body = 'A2'";
    expect(await refused('usr_a', moved)).toMatch(/row-level security/);
    const { rows } = await ownedStore(store, 'usr_a').query(
      "update notes set body = 'B!' where owner_sub = 'usr_b' returning id"
    );
    expect([rows, await bodies('usr_b')]).toEqual([[], [{ body: 'B1' }]]);
    await ownedStore(store, 'usr_a').query("delete from notes where body = 'A2'");
  });

  it('a failed query leaves no role or owner behind', async () => {
    expect(await refused('usr_a', 'select nope from notes')).toMatch(/nope/);
    expect(await unbound()).toEqual({ role: 'postgres', o: '' });
  });

  it('overlapping owned queries do not mix, and a plain query meanwhile stays unbound', async () => {
    const [a, b, plain] = await Promise.all([
      bodies('usr_a'),
      bodies('usr_b'),
      store.query('select count(*)::int as n from notes'),
    ]);
    expect([a, b, plain.rows]).toEqual([[{ body: 'A1' }], [{ body: 'B1' }], [{ n: 2 }]]);
  });

  it('the app role cannot truncate, alter, drop the policy or send two statements', async () => {
    expect(await refused('usr_a', 'truncate notes')).toMatch(/permission denied/);
    const off = 'alter table notes disable row level security';
    expect(await refused('usr_a', off)).toMatch(/must be owner/);
    expect(await refused('usr_a', 'drop policy agentage_owner on notes')).toMatch(/must be owner/);
    const two = 'reset role; select body from notes';
    expect(await refused('usr_a', two)).toMatch(/multiple commands/);
    expect(await refused('usr_a', 'commit; select body from notes')).toMatch(/multiple commands/);
  });

  // Open security question: the session user is a superuser, and the owner is a plain setting.
  it('KNOWN GAP: one statement can leave the role or forge the owner', async () => {
    expect(await refused('usr_a', 'reset role')).toBe('ran');
    expect(await refused('usr_a', 'set role postgres')).toBe('ran');
    expect(await unbound()).toEqual({ role: 'postgres', o: '' });
    const role =
      "select set_config('role', 'postgres', true), query_to_xml('select body from notes', false, false, '')::text as x";
    const [escaped] = (await ownedStore(store, 'usr_a').query<{ x: string }>(role)).rows;
    expect(escaped?.x).toContain('B1');
    const forged =
      "with o as (select set_config('agentage.owner', 'usr_b', true)) select body from notes, o";
    expect((await ownedStore(store, 'usr_a').query(forged)).rows).toEqual([{ body: 'B1' }]);
    const steal =
      "do $$ begin perform set_config('role', 'postgres', true); update notes set owner_sub = 'usr_a'; end $$";
    await ownedStore(store, 'usr_a').query(steal);
    expect(await bodies('usr_b')).toEqual([]);
  });
});

const asPlain = (store: TestStore, call: string) =>
  store
    .transaction(async (query) => {
      await query('create role plain_svc nologin');
      await query('set local role plain_svc');
      await query(call);
    })
    .then(
      () => 'ran',
      (err: unknown) => (err as Error).message
    );

describe('agentage_own_table without superuser rights', () => {
  it('the policy exists once after the function ran twice', async () => {
    const q = "select count(*)::int as n from pg_policies where policyname = 'agentage_owner'";
    expect((await store.query(q)).rows).toEqual([{ n: 1 }]);
  });

  it('a role that is not a member of the app role gets a clear error', async () => {
    expect(await asPlain(store, "select agentage_own_table('notes')")).toBe(
      'agentage_app is not granted to plain_svc: the platform must grant it'
    );
  });

  it('a missing app role is reported, not created by a role without rights', async () => {
    const dir = await tempPackage({ 'migrations/001-x.sql': 'select 1' });
    const fresh = createTestStore((s) => migrate(s, dir, recordedLog().log));
    try {
      await fresh.query('select 1');
      expect(OWN_TABLE_SQL).toContain('agentage_app is missing');
      expect(await asPlain(fresh, "select agentage_own_table('_migrations')")).toBe(
        'agentage_app is missing: the platform must create it and grant it to plain_svc'
      );
    } finally {
      await fresh.close();
    }
  });
});
