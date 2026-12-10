import { readFile } from 'node:fs/promises';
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
const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
// The tables of public, a child of a foreign key before its parent, so a delete never meets a key with no cascade.
// The depth of a table is the longest chain of keys from it up to a table that references none. A key of a table
// to itself is left out: one statement removes each row of the user of that table.
const TABLES: DbCall = {
  op: 'all',
  sql: `with recursive rel as (
    select c.oid, c.relname as name from pg_catalog.pg_class c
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
  select r.name, coalesce(max(w.depth + 1), 0) as depth
  from rel r left join walk w on w.child = r.oid
  group by r.name order by depth desc, r.name`,
};

// `<ext>/<database>`: where the rows are. One count by table with rows.
export type Count = { place: string; table: string; rows: number };

export type UserRows = {
  // The places `<ext>/<database>` that have a postgres database. Empty when data.json names none: the commands
  // have nothing to say of postgres then, and they reach no database.
  places: string[];
  // One statement by table, each its own transaction: a table that fails stops here, and the tables before it stay
  // removed.
  remove(sub: string): Promise<Count[]>;
  end(): Promise<void>;
};

type Base = { target: PgTarget; place: string };

const tablesOf = async (postgres: PgDatabases, t: PgTarget, sub: string): Promise<string[]> =>
  ((await postgres.adminCall(t, sub, TABLES)) as { name: string }[]).map((r) => r['name']);

const userRows = (postgres: PgDatabases, bases: Base[]): UserRows => ({
  places: bases.map((b) => b.place),
  async remove(sub) {
    const counts: Count[] = [];
    for (const { target, place } of bases)
      for (const table of await tablesOf(postgres, target, sub)) {
        const call: DbCall = {
          op: 'run',
          sql: `delete from public.${ident(table)} where owner = $1`,
          params: [sub],
        };
        const rows = ((await postgres.adminCall(target, sub, call)) as { changes: number }).changes;
        if (rows > 0) counts.push({ place, table, rows });
      }
    return counts;
  },
  end: postgres.end,
});

// With no postgres database in data.json: the commands reach no database and say nothing of postgres.
const NO_ROWS: UserRows = {
  places: [],
  remove: async () => [],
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
      place: `${svc.ext}/${database}`,
    }));
  });
  if (!bases.length) return NO_ROWS;
  const secrets = env['AGENTAGE_DATA_SECRETS_DIR'] ?? '/run/secrets';
  return userRows(createPgDatabases({ logins: fileLogins(secrets, log), log }), bases);
};
