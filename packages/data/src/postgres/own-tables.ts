import type pg from 'pg';
import { SharedError } from '@agentage/extension/internal';
import { type PgRoles } from '../pg-logins.js';
import { ownedTableSql } from './caller.js';

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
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

const ownSequences = async (client: pg.ClientBase, users: string) => {
  for (const { relname } of (await client.query<{ relname: string }>(SEQUENCES)).rows) {
    const s = `public.${ident(relname)}`;
    await client.query(
      `revoke all on sequence ${s} from public, ${users}; grant usage on sequence ${s} to ${users}`
    );
  }
};

// Every table of public under the owned-table rule; app and admin get DML and no more.
export const ownTables = async (client: pg.ClientBase, { app, admin }: PgRoles) => {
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
    await client.query(ownedTableSql(relname, admin, { partition }));
    await client.query(`revoke all on ${t} from public, ${users}`);
    await client.query(`grant select, insert, update, delete on ${t} to ${users}`);
  }
  await ownSequences(client, users);
};
