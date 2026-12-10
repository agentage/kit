import { SharedError } from '../shared/shared-error.js';
import { type PgRow } from './pg-statement.js';

// Spec 8.2: the setting that agentage.caller() reads; the data service signs its value.
export const CALLER_SETTING = 'agentage.caller';
// The same rule as the user token check: no '|', so the parts of a value never mix.
export const SUB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

export type TableAt = { schema?: string; partition?: boolean };

// Spec 8.2 rule, one statement by entry (a driver that runs one statement by call takes them so);
// a partition gets owner from its parent but needs its own policies (a direct read uses them).
export const ownedTableStatements = (
  table: string,
  adminRole: string,
  at: TableAt = {}
): string[] => {
  const [t, admin] = [`${ident(at.schema ?? 'public')}.${ident(table)}`, literal(adminRole)];
  const rule = `owner = (select agentage.caller()) or current_user = ${admin}`;
  const add = at.partition
    ? ''
    : 'add column if not exists owner text not null default agentage.caller(),';
  return [
    `alter table ${t} ${add} enable row level security, force row level security`,
    // An owner column of the author's keeps no default or NULL of its own.
    `alter table ${t} alter column owner set default agentage.caller(), alter column owner set not null`,
    `drop policy if exists agentage_owner on ${t}`,
    `create policy agentage_owner on ${t} as restrictive using (${rule}) with check (${rule})`,
    `drop policy if exists agentage_all on ${t}`,
    `create policy agentage_all on ${t} using (true) with check (true)`,
  ];
};

// The same rule as one text: the form the catalog check of the data service compares.
export const ownedTableSql = (table: string, adminRole: string, at: TableAt = {}): string =>
  ownedTableStatements(table, adminRole, at).join(';\n');

// What ownTables needs of a connection: text in, rows out (a client of pg, or a transaction of PGlite).
export interface PgClient {
  query<R = PgRow>(text: string): Promise<{ rows: R[] }>;
}
// The roles that reach a database: app and admin get DML and no more.
export type PgRoles = { app: string; admin: string };

// Parents first: a partition gets the owner column from its parent, then its own rule.
const TABLES = `select c.relname, c.relispartition as partition,
    a.atttypid is not null and a.atttypid <> 'pg_catalog.text'::pg_catalog.regtype as wrong
  from pg_catalog.pg_class c left join pg_catalog.pg_attribute a on a.attrelid = c.oid
    and a.attname = 'owner' and not a.attisdropped
  where c.relnamespace = 'public'::pg_catalog.regnamespace and c.relkind in ('r', 'p')
  order by c.relispartition, c.relname`;
const SEQUENCES = `select relname from pg_catalog.pg_class
  where relnamespace = 'public'::pg_catalog.regnamespace and relkind = 'S' order by 1`;
type Table = { relname: string; partition: boolean; wrong: boolean };

const ownSequences = async (client: PgClient, users: string) => {
  for (const { relname } of (await client.query<{ relname: string }>(SEQUENCES)).rows) {
    const s = `public.${ident(relname)}`;
    await client.query(`revoke all on sequence ${s} from public, ${users}`);
    await client.query(`grant usage on sequence ${s} to ${users}`);
  }
};

// Every table of public under the owned-table rule; app and admin get DML and no more.
export const ownTables = async (client: PgClient, { app, admin }: PgRoles): Promise<void> => {
  const { rows } = await client.query<Table>(TABLES);
  const bad = rows.find((r) => r.wrong);
  if (bad)
    throw new SharedError(
      'BAD_SQL',
      `table ${bad.relname}: column owner is the service's own: text or none`
    );
  const users = `${ident(app)}, ${ident(admin)}`;
  for (const { relname, partition } of rows) {
    const t = `public.${ident(relname)}`;
    for (const statement of ownedTableStatements(relname, admin, { partition }))
      await client.query(statement);
    await client.query(`revoke all on ${t} from public, ${users}`);
    await client.query(`grant select, insert, update, delete on ${t} to ${users}`);
  }
  await ownSequences(client, users);
};
