import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLog, ownedTableSql } from '@agentage/extension/internal';
import { dataLog } from './app.js';
import { rowsOf } from './ops-pg.js';
import { createPgDatabases } from './pg-databases.js';
import type * as pgd from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import { PG_DATA_FILE, pgSecrets } from './test-support/pg-server.js';
import { livePg, pgFixture, type PgFixture } from './test-support/postgres.js';

// The size of each page that copy asks for, in the order of its calls: read from the SQL of the admin calls.
const asked: { table: string; size: number }[] = [];
vi.mock('./pg-databases.js', async (load) => {
  const real = await load<typeof pgd>();
  return {
    ...real,
    createPgDatabases: (deps: pgd.PgDatabasesDeps) => {
      const made = real.createPgDatabases(deps);
      return {
        ...made,
        adminCall: (...args: Parameters<typeof made.adminCall>) => {
          const page = /from (?:only\s+)?public\."([^"]+)" x where[\s\S]*limit (\d+)$/.exec(
            args[2].sql ?? ''
          );
          if (page) asked.push({ table: page[1] ?? '', size: Number(page[2]) });
          return made.adminCall(...args);
        },
      };
    },
  };
});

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
  beforeEach(() => {
    asked.length = 0;
  });
  const pages = (table: string) => asked.filter((p) => p.table === table).map((p) => p.size);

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

  it('copy: one file of JSON lines by table, with the rows of that user only', async () => {
    await filled();
    // A bigint keeps its digits in the JSON text of postgres.
    await fx.sql('alter table notes add column if not exists n bigint');
    await fx.sql("update notes set n = 9007199254740993 where body = 'a2'");
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-a', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'notes', rows: 2 },
      ]);
      const lines = readFileSync(
        join(env.dir, 'out', 'notes', 'postgres', 'pg', 'notes.jsonl'),
        'utf8'
      );
      // A column by column, and a bigint with its digits.
      expect(lines).toMatch(
        /^\{"id":\d+,"body":"a1","owner":"user-a","n":null\}\n\{"id":\d+,"body":"a2","owner":"user-a","n":9007199254740993\}\n$/
      );
      expect(await rows?.copy('nobody', join(env.dir, 'none'))).toEqual([]);
      expect(existsSync(join(env.dir, 'none'))).toBe(false);
    } finally {
      await rows?.end();
    }
  });

  it('copy writes one row on one line: a json value that is on several lines in its column', async () => {
    // Two rows of user-a, whatever the tests before left.
    const clean = await rowsOf(container(), dataLog('0.1.0'));
    await clean?.remove('user-a');
    await clean?.end();
    await filled();
    await fx.sql('alter table notes add column if not exists doc json');
    await fx.sql(`update notes set doc = $1::json where owner = 'user-a'`, [
      '{\n  "a": [1, 2],\n  "b": "x\\ny"\n}',
    ]);
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-a', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'notes', rows: 2 },
      ]);
      const lines = readFileSync(
        join(env.dir, 'out', 'notes', 'postgres', 'pg', 'notes.jsonl'),
        'utf8'
      )
        .trimEnd()
        .split('\n');
      expect(lines).toHaveLength(2);
      for (const line of lines)
        expect((JSON.parse(line) as { doc: unknown }).doc).toEqual({ a: [1, 2], b: 'x\ny' });
    } finally {
      await rows?.end();
      await fx.sql('alter table notes drop column if exists doc');
    }
  });

  it('copy and remove take each ordinary table by itself: the rows of a child of an INHERITS parent are in that child alone', async () => {
    // The rule of the kit applies to such a child, and it is an ordinary table in the list.
    await made('z_parent', ['create table z_parent (id serial primary key, body text)']);
    await made('z_child', ['create table z_child (extra text) inherits (z_parent)']);
    await fx.sql("insert into z_parent (owner, body) values ('user-i', 'in the parent')");
    await fx.sql(
      "insert into z_child (owner, body, extra) values ('user-i', 'in the child', 'more')"
    );
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      const each = [
        { place: 'notes/pg', table: 'z_child', rows: 1 },
        { place: 'notes/pg', table: 'z_parent', rows: 1 },
      ];
      expect(await rows?.copy('user-i', join(env.dir, 'out'))).toEqual(each);
      const file = (table: string) =>
        readFileSync(join(env.dir, 'out', 'notes', 'postgres', 'pg', `${table}.jsonl`), 'utf8');
      expect(file('z_parent')).toContain('in the parent');
      expect(file('z_parent')).not.toContain('in the child');
      expect(file('z_child')).toContain('in the child');
      expect(await rows?.remove('user-i')).toEqual(each);
      expect(await count("z_child where owner = 'user-i'")).toEqual([{ n: 0 }]);
      expect(await count("z_parent where owner = 'user-i'")).toEqual([{ n: 0 }]);
    } finally {
      await rows?.end();
      await fx.sql('drop table z_child, z_parent');
    }
  });

  it('copy writes each file from new: a file of a run before is not added to, and a table with no row leaves none', async () => {
    // An export unpacked back into the folder: its two old files.
    const out = join(mkdtempSync(join(tmpdir(), 'ops-pg-old-')), 'user-a');
    const old = join(out, 'notes', 'postgres', 'pg');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'notes.jsonl'), '{"old":1}\n');
    writeFileSync(join(old, 'gone.jsonl'), '{"old":2}\n');
    const rows = await rowsOf(container(), dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-a', out)).toEqual([
        { place: 'notes/pg', table: 'notes', rows: 2 },
      ]);
      expect(readFileSync(join(old, 'notes.jsonl'), 'utf8').trimEnd().split('\n')).toHaveLength(2);
      expect(existsSync(join(old, 'gone.jsonl'))).toBe(false);
      // The new folder took the name of the old one, and no folder of work stays.
      expect(readdirSync(dirname(old))).toEqual(['pg']);
    } finally {
      await rows?.end();
    }
  });

  it('copy cuts a page of big rows and grows again after it: a user whose rows are too big for one page is exported all the same', async () => {
    // A fresh table, so its rows are in the order of their insert: seven small rows, then eight of 2.1 MiB,
    // then thirty small rows again. The page of 8 is over the reply cap of a call (16 MiB), so it is read
    // again in two pages of 4. Then the size grows by one row with each page that passes.
    await made('bigs', ['create table bigs (id serial primary key, body text)']);
    await fx.sql(
      `insert into bigs (owner, body) select 'user-f', case when g <= 7 or g > 15 then 'f' || g else repeat('x', 2202009) end
       from generate_series(1, 45) g`
    );
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-f', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'bigs', rows: 45 },
      ]);
      const read = readFileSync(
        join(env.dir, 'out', 'notes', 'postgres', 'pg', 'bigs.jsonl'),
        'utf8'
      );
      const got = read
        .trimEnd()
        .split('\n')
        .map((l) => JSON.parse(l) as { id: number; body: string });
      expect(got.map((r) => r.id)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1));
      expect(got.filter((r) => r.body.length === 2202009).map((r) => r.id)).toEqual(
        Array.from({ length: 8 }, (_, i) => i + 8)
      );
      expect(pages('bigs')).toEqual([1, 2, 4, 8, 4, 4, 4, 5, 6, 7, 8, 9]);
    } finally {
      await rows?.end();
    }
  });

  it('copy counts a page in bytes of UTF-8, as the reply cap does: a page of wide rows stops growing at 4 MiB', async () => {
    // 40 rows of 100000 euro signs: 300000 bytes in each and 100000 characters. In bytes a page of 16 is
    // over 4 MiB, so the size stays at 16. In characters it is under it, and a page of 32 would follow.
    await made('wide', ['create table wide (id serial primary key, body text)']);
    await fx.sql(
      "insert into wide (owner, body) select 'user-w', repeat('€', 100000) from generate_series(1, 40)"
    );
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-w', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'wide', rows: 40 },
      ]);
      expect(pages('wide')).toEqual([1, 2, 4, 8, 16, 16]);
    } finally {
      await rows?.end();
      await fx.sql('drop table wide');
    }
  });

  it('copy stops on one row over the reply cap of a call, names the table, and leaves the export that is there', async () => {
    // The reply cap of a call is 16 MiB: one row of 17.2 MB is over it, and no page can be smaller. The table
    // before it in the order is written, into the folder of the new export only.
    await made('aaa', ['create table aaa (id serial primary key, body text)']);
    await fx.sql("insert into aaa (owner, body) values ('user-h', 'h1')");
    await made('huge', ['create table huge (id serial primary key, body text)']);
    await fx.sql("insert into huge (owner, body) values ('user-h', repeat('x', 17200000))");
    // An export of a run before, unpacked back into the folder.
    const out = join(mkdtempSync(join(tmpdir(), 'ops-pg-old-')), 'user-h');
    const home = join(out, 'notes', 'postgres', 'pg');
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'notes.jsonl'), '{"old":1}\n');
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      await expect(rows?.copy('user-h', out)).rejects.toThrow(
        'refused: one row of notes/pg/huge is over the reply cap of a call; export it by hand'
      );
      expect(readdirSync(home)).toEqual(['notes.jsonl']);
      expect(readFileSync(join(home, 'notes.jsonl'), 'utf8')).toBe('{"old":1}\n');
      // The folder of work went: only the old export is there.
      expect(readdirSync(dirname(home))).toEqual(['pg']);
    } finally {
      await rows?.end();
      await fx.sql('drop table huge');
      await fx.sql('drop table aaa');
    }
  });

  it('copy refuses a table whose name is not a file name before a folder goes, and names it', async () => {
    // With the rule of the kit: without it the catalog check of the service refuses the database first.
    await made('odd.name', ['create table "odd.name" (id serial primary key, body text)']);
    // An export of a run before, unpacked back into the folder.
    const out = join(mkdtempSync(join(tmpdir(), 'ops-pg-old-')), 'user-a');
    const old = join(out, 'notes', 'postgres', 'pg', 'notes.jsonl');
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, '{"old":1}\n');
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      await expect(rows?.copy('user-a', out)).rejects.toThrow(
        'refused: table odd.name of notes/pg is not a file name; export it by hand'
      );
      expect(readFileSync(old, 'utf8')).toBe('{"old":1}\n');
    } finally {
      await rows?.end();
      await fx.sql('drop table "odd.name"');
    }
  });

  it('copy reads in pages: a user with more rows than one page gets each of them once', async () => {
    await fx.sql(
      "insert into notes (owner, body) select 'user-c', 'c' || g from generate_series(1, 205) g"
    );
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-c', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'notes', rows: 205 },
      ]);
      const file = join(env.dir, 'out', 'notes', 'postgres', 'pg', 'notes.jsonl');
      const bodies = readFileSync(file, 'utf8')
        .trimEnd()
        .split('\n')
        .map((l) => (JSON.parse(l) as { body: string }).body);
      expect(new Set(bodies).size).toBe(205);
    } finally {
      await rows?.end();
    }
  });

  it('copy goes through a partitioned table: each row of each partition is in the file once', async () => {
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
    // More rows than two pages, half in each partition.
    await fx.sql(
      "insert into parts (owner, k, body) select 'user-d', g % 4, 'd' || g from generate_series(1, 240) g"
    );
    const env = container();
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      expect(await rows?.copy('user-d', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', table: 'parts', rows: 240 },
      ]);
      const found = readFileSync(
        join(env.dir, 'out', 'notes', 'postgres', 'pg', 'parts.jsonl'),
        'utf8'
      );
      const ids = found
        .trimEnd()
        .split('\n')
        .map((l) => (JSON.parse(l) as { id: number }).id);
      expect(ids).toHaveLength(240);
      expect(new Set(ids).size).toBe(240);
    } finally {
      await rows?.end();
    }
  });

  it('remove goes through a partitioned parent: the rows of each partition go, with one count', async () => {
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

  it('remove goes up a chain of three tables from its leaf: the walk takes each step, not its base alone', async () => {
    // The parent sorts before its child by name at each step, and no key has a cascade: an order by name
    // stops on a_root first.
    await made('a_root', ['create table a_root (id serial primary key, body text)']);
    await made('m_child', [
      'create table m_child (id serial primary key, root int references a_root (id), body text)',
    ]);
    await made('z_leaf', [
      'create table z_leaf (id serial primary key, child int references m_child (id), body text)',
    ]);
    await fx.sql("insert into a_root (owner, body) values ('user-w', 'w1'), ('user-b', 'b2')");
    await fx.sql(
      "insert into m_child (owner, root, body) select 'user-w', id, 'w' from a_root where owner = 'user-w'"
    );
    await fx.sql(
      "insert into z_leaf (owner, child, body) select 'user-w', id, 'w' from m_child where owner = 'user-w'"
    );
    const rows = await rowsOf(container(), dataLog('0.1.0'));
    try {
      expect(await rows?.remove('user-w')).toEqual([
        { place: 'notes/pg', table: 'z_leaf', rows: 1 },
        { place: 'notes/pg', table: 'm_child', rows: 1 },
        { place: 'notes/pg', table: 'a_root', rows: 1 },
      ]);
      for (const table of ['z_leaf', 'm_child']) expect(await count(table)).toEqual([{ n: 0 }]);
      expect(await count("a_root where owner = 'user-b'")).toEqual([{ n: 1 }]);
    } finally {
      await rows?.end();
      await fx.sql('drop table z_leaf, m_child, a_root');
    }
  });

  it('two places: each service is read into its own folder, and a count names its place', async () => {
    // A second service on the database of the first. The estate gives each service its own database; the
    // loop over the places is the same.
    const env = container({
      services: {
        notes: PG_DATA_FILE.services.notes,
        other: { ext: 'other', databases: { pg: { type: 'postgres' } } },
      },
    });
    for (const sub of ['owner', 'app', 'admin'])
      await copyFile(
        join(env.AGENTAGE_DATA_SECRETS_DIR, sub, 'notes'),
        join(env.AGENTAGE_DATA_SECRETS_DIR, sub, 'other')
      );
    await fx.sql("insert into notes (owner, body) values ('user-t', 't1')");
    const rows = await rowsOf(env, dataLog('0.1.0'));
    try {
      const one = { table: 'notes', rows: 1 };
      expect(rows?.places).toEqual(['notes/pg', 'other/pg']);
      expect(await rows?.copy('user-t', join(env.dir, 'out'))).toEqual([
        { place: 'notes/pg', ...one },
        { place: 'other/pg', ...one },
      ]);
      for (const ext of ['notes', 'other'])
        expect(existsSync(join(env.dir, 'out', ext, 'postgres', 'pg', 'notes.jsonl'))).toBe(true);
      // The row is gone after the first place: the second gives no count.
      expect(await rows?.remove('user-t')).toEqual([{ place: 'notes/pg', ...one }]);
    } finally {
      await rows?.end();
    }
  });

  it('with no admin password mounted the rows cannot be reached: the command must stop', async () => {
    await fx.sql("insert into notes (owner, body) values ('user-u', 'kept')");
    const rows = await rowsOf(container({ admin: false }), dataLog('0.1.0'));
    try {
      await expect(rows?.remove('user-u')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      expect(await all()).toContainEqual({ owner: 'user-u', body: 'kept' });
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
    expect([
      none?.places,
      await none?.remove('user-a'),
      await none?.copy('user-a', '/nowhere'),
    ]).toEqual([[], [], []]);
    await none?.end();
    // A global postgres database is left out: the service gives one place, not the refusal.
    const globals = await rowsOf(
      container({ services: { tasks: PG_DATA_FILE.services.tasks } }),
      quiet
    );
    expect(globals?.places).toEqual(['tasks/pg2']);
    await globals?.end();
    const two = {
      ...PG_DATA_FILE.services.notes,
      databases: { pg: { type: 'postgres' }, pg2: { type: 'postgres' } },
    };
    await expect(rowsOf(container({ services: { notes: two } }), quiet)).rejects.toThrow(
      'two postgres databases'
    );
  });
});
