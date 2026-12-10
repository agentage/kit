import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog, ownedTableSql } from '@agentage/extension/internal';
import { dataLog } from './app.js';
import { rowsOf } from './ops-pg.js';
import { createPgDatabases } from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import { PG_DATA_FILE, pgSecrets } from './test-support/pg-server.js';
import { livePg, pgFixture, type PgFixture } from './test-support/postgres.js';

const live = livePg(3);
let fx: PgFixture;
beforeAll(async () => {
  if (live) fx = await pgFixture(5);
});
afterAll(async () => {
  await fx?.drop();
});

const quiet = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
const t = { service: 'notes', database: 'pg' };
const all = async () =>
  (await fx.sql('select owner, body from notes order by id')) as { owner: string; body: string }[];
// The container of the service: its data.json with the postgres database of notes, and its mounts. With
// `admin: false` the password of the admin login is not mounted.
const container = (more: { admin?: string | false; services?: object } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-pg-'));
  const file = join(dir, 'data.json');
  writeFileSync(
    file,
    JSON.stringify({
      ...PG_DATA_FILE,
      services: more.services ?? { notes: PG_DATA_FILE.services.notes },
    })
  );
  const admin = more.admin === false ? undefined : (more.admin ?? 'x');
  return {
    dir,
    AGENTAGE_DATA_FILE: file,
    AGENTAGE_DATA_SECRETS_DIR: pgSecrets(fx.ownerUrl, admin),
  };
};
const filled = async () => {
  const postgres = createPgDatabases({
    logins: fileLogins(pgSecrets(fx.ownerUrl, 'x')),
    log: quiet,
  });
  const put = (body: string) => ({
    op: 'run' as const,
    sql: 'insert into notes (body) values ($1)',
    params: [body],
  });
  await postgres.call(t, 'user-a', 'write', put('a1'));
  await postgres.call(t, 'user-a', 'write', put('a2'));
  await postgres.call(t, 'user-b', 'write', put('b1'));
  await postgres.end();
};
// A table of an extension with the rule of the kit, as its migration makes it (check.test.ts).
const made = async (table: string, ddl: string[]) => {
  const owner = new pg.Client(fx.ownerUrl);
  await owner.connect();
  try {
    for (const statement of ddl) await owner.query(statement);
    await owner.query(ownedTableSql(table, `${fx.owner}__x`));
  } finally {
    await owner.end();
  }
};
const count = (sql: string) =>
  fx.sql(`select count(*)::int as n from ${sql}`) as Promise<{ n: number }[]>;

describe.runIf(live)('the postgres rows of one user for the operator commands', () => {
  it('remove: the rows of the user go, the rows of another user stay; a user with no row is no count', async () => {
    await filled();
    const rows = await rowsOf(container(), dataLog('0.1.0'));
    try {
      expect(await rows?.remove('user-a')).toEqual([
        { place: 'notes/pg', table: 'notes', rows: 2 },
      ]);
      expect(await rows?.remove('nobody')).toEqual([]);
      expect(await all()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    } finally {
      await rows?.end();
    }
  });

  it('remove goes through a partitioned parent: the rows of each partition go, with one count', async () => {
    // The table of an extension with the rule of the kit, as its migration makes it (check.test.ts).
    const admin = `${fx.owner}__x`;
    const owner = new pg.Client(fx.ownerUrl);
    await owner.connect();
    try {
      await owner.query(
        'create table parts (id serial, k int, body text, primary key (id, k)) partition by range (k)'
      );
      await owner.query('create table parts0 partition of parts for values from (0) to (2)');
      await owner.query('create table parts1 partition of parts for values from (2) to (4)');
      await owner.query(ownedTableSql('parts', admin));
      for (const part of ['parts0', 'parts1'])
        await owner.query(ownedTableSql(part, admin, { partition: true }));
    } finally {
      await owner.end();
    }
    // Half of the rows in each partition.
    await fx.sql(
      "insert into parts (owner, k, body) select 'user-d', g % 4, 'd' || g from generate_series(1, 240) g"
    );
    const rows = await rowsOf(container(), dataLog('0.1.0'));
    try {
      expect(await rows?.remove('user-d')).toEqual([
        { place: 'notes/pg', table: 'parts', rows: 240 },
      ]);
      expect(await count("parts where owner = 'user-d'")).toEqual([{ n: 0 }]);
    } finally {
      await rows?.end();
    }
  });

  it('remove deletes a child before its parent: a key with no cascade does not stop the command', async () => {
    // The parent sorts before the child by name, and its key has no cascade.
    await made('a_posts', ['create table a_posts (id serial primary key, body text)']);
    await made('revisions', [
      'create table revisions (id serial primary key, post int references a_posts (id), body text)',
    ]);
    await fx.sql("insert into a_posts (owner, body) values ('user-e', 'e1'), ('user-b', 'b1')");
    await fx.sql(
      "insert into revisions (owner, post, body) select 'user-e', id, 'r' from a_posts where owner = 'user-e'"
    );
    const rows = await rowsOf(container(), dataLog('0.1.0'));
    try {
      expect(await rows?.remove('user-e')).toEqual([
        { place: 'notes/pg', table: 'revisions', rows: 1 },
        { place: 'notes/pg', table: 'a_posts', rows: 1 },
      ]);
      expect(await count("revisions where owner = 'user-e'")).toEqual([{ n: 0 }]);
      expect(await count("a_posts where owner = 'user-b'")).toEqual([{ n: 1 }]);
    } finally {
      await rows?.end();
    }
  });

  it('with no admin password mounted the rows cannot be reached: the command must stop', async () => {
    const rows = await rowsOf(container({ admin: false }), dataLog('0.1.0'));
    try {
      await expect(rows?.remove('user-a')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      expect((await all()).length).toBeGreaterThan(0);
    } finally {
      await rows?.end();
    }
  });

  it('is nothing outside the container of the service, with no postgres database, or with two in one service', async () => {
    expect(await rowsOf({ AGENTAGE_DATA_SECRETS_DIR: '/nowhere' }, quiet)).toBeUndefined();
    // A data.json that is named and cannot be read is an error: the rows are never skipped in silence.
    await expect(rowsOf({ AGENTAGE_DATA_FILE: 'no-such-file' }, quiet)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    const lite = { ...PG_DATA_FILE.services.notes, databases: { lite: {} } };
    // A data.json with no postgres database: the commands reach no database and say nothing of postgres.
    const none = await rowsOf(container({ services: { notes: lite } }), quiet);
    expect([none?.places, await none?.remove('user-a')]).toEqual([[], []]);
    await none?.end();
    const two = {
      ...PG_DATA_FILE.services.notes,
      databases: { pg: { type: 'postgres' }, pg2: { type: 'postgres' } },
    };
    await expect(rowsOf(container({ services: { notes: two } }), quiet)).rejects.toThrow(
      'two postgres databases'
    );
  });
});
