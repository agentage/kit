import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  databaseTypeOf,
  type DbCall,
  isGlobalDatabase,
  type Log,
} from '@agentage/extension/internal';
import { type Env } from './config.js';
import { parseDataFile } from './data-file.js';
import { createPgDatabases, type PgDatabases } from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import type { PgTarget } from './postgres/pools.js';

// The postgres rows of one user for the operator commands (spec section 9). Every table of public is under the
// owned-table rule of the kit (pg-rule.ts): its column owner holds the sub. Each call runs as the admin login of
// the service, the login of the admin door: that login passes the policy.
const HOST = { kind: 'cloud' } as const;
// A page is PAGE rows at most. It starts at one row and doubles while a page stays under PAGE_BYTES of text,
// in bytes of UTF-8 as the reply cap counts. A page over the reply cap of a call (16 MiB, db-run.ts) is read
// again in two, down to one row.
const PAGE = 100;
const PAGE_BYTES = 4 * 1024 * 1024;
const FILE_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
// An ordinary table reads and deletes its own rows only (ONLY): a read through a parent gives the rows of a
// child of an old-style INHERITS parent too, so they would be counted twice. A partitioned parent is read
// without ONLY: its partitions hold the rows, and they are not in the list.
const only = (kind: string) => (kind === 'p' ? '' : 'only ');
// The tables of public, a child of a foreign key before its parent, so a delete never meets a key with no cascade.
// The depth of a table is the longest chain of keys from it up to a table that references none. A key of a table
// to itself is left out: one statement removes each row of the user of that table.
const TABLES: DbCall = {
  op: 'all',
  sql: `with recursive rel as (
    select c.oid, c.relname as name, c.relkind as kind from pg_catalog.pg_class c
    where c.relnamespace = 'public'::pg_catalog.regnamespace and c.relkind in ('r', 'p') and not c.relispartition
  ), edge as (
    select conrelid as child, confrelid as parent from pg_catalog.pg_constraint
    where contype = 'f' and connamespace = 'public'::pg_catalog.regnamespace and conrelid <> confrelid
  ), walk as (
    select e.child, e.parent, 0 as depth, array[e.child] as path from edge e
    union all
    select w.child, e.parent, w.depth + 1, w.path || e.child
    from walk w join edge e on e.child = w.parent where not e.child = any (w.path)
  )
  select r.name, r.kind, coalesce(max(w.depth + 1), 0) as depth
  from rel r left join walk w on w.child = r.oid
  group by r.name, r.kind order by depth desc, r.name`,
};

// `<ext>/<database>`: where the rows are. One count by table with rows.
export type Count = { place: string; table: string; rows: number };

export type UserRows = {
  // The places `<ext>/<database>` that have a postgres database. Empty when data.json names none: the commands
  // have nothing to say of postgres then, and they reach no database.
  places: string[];
  // One statement by table, each its own transaction: a table that fails stops here, and the tables before it stay
  // removed. `onCount`, when given, gets one Count after each table that removed rows, so a stop on a later
  // table keeps their account.
  remove(sub: string, onCount?: (count: Count) => void): Promise<Count[]>;
  // The rows of the user as JSON lines: `<dir>/<ext>/postgres/<database>/<table>.jsonl`, one row by line. The
  // folder `<ext>/postgres` is written from new.
  copy(sub: string, dir: string): Promise<Count[]>;
  end(): Promise<void>;
};

type Base = { target: PgTarget; ext: string; place: string };
type Table = { name: string; kind: string };
type Row = { oid: string; tid: string; row: string };
const tooLarge = (err: unknown) => (err as { code?: unknown } | null)?.code === 'TOO_LARGE';

const tablesOf = (postgres: PgDatabases, t: PgTarget, sub: string): Promise<Table[]> =>
  postgres.adminCall(t, sub, TABLES) as Promise<Table[]>;

const userRows = (postgres: PgDatabases, bases: Base[]): UserRows => ({
  places: bases.map((b) => b.place),
  async remove(sub, onCount) {
    const counts: Count[] = [];
    for (const { target, place } of bases)
      for (const { name: table, kind } of await tablesOf(postgres, target, sub)) {
        const call: DbCall = {
          op: 'run',
          sql: `delete from ${only(kind)} public.${ident(table)} where owner = $1`,
          params: [sub],
        };
        const rows = ((await postgres.adminCall(target, sub, call)) as { changes: number }).changes;
        if (rows > 0) {
          const count = { place, table, rows };
          counts.push(count);
          onCount?.(count);
        }
      }
    return counts;
  },
  async copy(sub, dir) {
    const counts: Count[] = [];
    // Every table name of every place is checked before a folder goes: a refusal leaves the export that
    // is there.
    const lists = await Promise.all(
      bases.map(async (b) => [b, await tablesOf(postgres, b.target, sub)] as const)
    );
    for (const [b, tables] of lists)
      for (const { name } of tables)
        if (!FILE_NAME.test(name))
          throw new Error(
            `refused: table ${name} of ${b.place} is not a file name; export it by hand`
          );
    for (const [{ target, ext, place }, tables] of lists) {
      const home = join(dir, ext, 'postgres', target.database);
      // The place is written into a new folder beside the old export of it. The old export goes, and the new
      // folder takes its name, when each table is written. So an export unpacked back into the folder is not
      // mixed with this one, and a refusal leaves the export that is there.
      const fresh = `${home}.new-${randomBytes(6).toString('hex')}`;
      // One folder for the place, made at its first row. `made` tells at the end whether the place wrote.
      let made = false;
      try {
        for (const { name: table, kind } of tables) {
          const out = join(fresh, `${table}.jsonl`);
          // The pages go by a cursor (the table and the place of the row), not by an offset: a row that a user
          // updates or writes meanwhile does not shift the others. What can still happen is in the docs.
          const statement = (after: string[] | undefined, size: number): DbCall => ({
            op: 'all',
            // The JSON text comes from postgres itself, a column by column: a bigint keeps its digits. A line
            // feed and a carriage return in it are white space between the parts of a json value (a string
            // has them escaped), so each goes out as a space: one row is one line.
            sql: `select x.tableoid::text as oid, x.ctid::text as tid,
                replace(replace(row_to_json(x)::text, chr(10), ' '), chr(13), ' ') as row
              from ${only(kind)} public.${ident(table)} x where x.owner = $1${
                after ? ' and (x.tableoid, x.ctid) > ($2::oid, $3::tid)' : ''
              }
              order by x.tableoid, x.ctid limit ${size}`,
            params: after ? [sub, ...after] : [sub],
          });
          // One page. A page over the reply cap of a call is read again from the same cursor in two, down to
          // one row: then the command stops, as no caller can read that row through the service.
          const read = async (after: string[] | undefined, size: number) => {
            for (let n = size; ; n = Math.max(1, n >> 1)) {
              try {
                const got = (await postgres.adminCall(target, sub, statement(after, n))) as Row[];
                return { got, size: n };
              } catch (err) {
                if (!tooLarge(err)) throw err;
                if (n === 1)
                  throw new Error(
                    `refused: one row of ${place}/${table} is over the reply cap of a call; export it by hand`
                  );
              }
            }
          };
          let rows = 0;
          for (let after: string[] | undefined, size = 1, top = PAGE; ;) {
            const page = await read(after, size);
            const { got } = page;
            if (!got.length) break;
            const text = got.map((r) => `${r['row']}\n`).join('');
            if (!made) void (await mkdir(fresh, { recursive: true, mode: 0o700 }), (made = true));
            // The file is written from new: a file of a run before is not added to.
            await (rows
              ? appendFile(out, text, { mode: 0o600 })
              : writeFile(out, text, { mode: 0o600 }));
            rows += got.length;
            const last = got.at(-1);
            if (got.length < page.size || !last) break;
            after = [last['oid'], last['tid']];
            // The bytes of the page are those of UTF-8, as the reply cap counts them.
            const bytes = got.reduce((n, r) => n + Buffer.byteLength(r['row']), 0);
            // `top` is the largest size that is asked for in this table. A cut brings it down at once. A page
            // of that size under PAGE_BYTES raises it by one row: the size grows again after a cut, and a table
            // with large rows here and there makes few pages that fail.
            if (page.size < size) top = page.size;
            else if (size === top && top < PAGE && bytes < PAGE_BYTES) top++;
            size = bytes < PAGE_BYTES ? Math.min(size * 2, top) : Math.min(size, top);
          }
          if (rows) counts.push({ place, table, rows });
        }
        await rm(home, { recursive: true, force: true });
        if (made) await rename(fresh, home);
      } catch (err) {
        await rm(fresh, { recursive: true, force: true });
        throw err;
      }
    }
    return counts;
  },
  end: postgres.end,
});

// With no postgres database in data.json: the commands reach no database and say nothing of postgres.
const NO_ROWS: UserRows = {
  places: [],
  remove: async () => [],
  copy: async () => [],
  end: async () => undefined,
};

// In the container of the service data.json and the secrets are there, so the rows are reached. Elsewhere (the
// service is stopped, and the image runs once with the data folder) the answer is undefined: a command then
// says that the rows of postgres are not covered.
export const rowsOf = async (env: Env, log: Log): Promise<UserRows | undefined> => {
  const dataFile = env['AGENTAGE_DATA_FILE'];
  if (!dataFile) return undefined;
  const file = parseDataFile(await readFile(dataFile, 'utf8'), dataFile);
  const isPg = (entry: Parameters<typeof databaseTypeOf>[0]) =>
    databaseTypeOf(entry, HOST.kind) === 'postgres' && !isGlobalDatabase(entry);
  const bases = Object.entries(file.services).flatMap(([service, svc]) => {
    const names = Object.entries(svc.databases)
      .filter(([, entry]) => isPg(entry))
      .map(([name]) => name);
    // The estate gives a service one postgres database (pg-route.ts).
    if (names.length > 1) throw new Error(`refused: service ${service} has two postgres databases`);
    return names.map((database) => ({
      target: { service, database },
      ext: svc.ext,
      place: `${svc.ext}/${database}`,
    }));
  });
  if (!bases.length) return NO_ROWS;
  const secrets = env['AGENTAGE_DATA_SECRETS_DIR'] ?? '/run/secrets';
  return userRows(createPgDatabases({ logins: fileLogins(secrets, log), log }), bases);
};
