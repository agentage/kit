import pg from 'pg';
import { type Log, SharedError } from '@agentage/extension/internal';
import { type PgRoles } from '../pg-logins.js';
import { CALLER_FUNCTION_SQL } from './caller.js';
import { SIGNALS, WRITERS } from './lockdown.js';
import { LOGIN_CHANGED, pgError } from './pools.js';

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

// Run as agentage_guard in one transaction: the guard owns the database, so it may make all of these.
export const guardInstallSql = ({ owner, app, admin }: PgRoles): string[] => {
  const users = [owner, app, admin].map(ident).join(', ');
  return [
    'select pg_catalog.pg_advisory_xact_lock(7101)',
    'create schema if not exists agentage',
    'revoke all on schema agentage from public',
    `grant usage on schema agentage to ${users}`,
    'create extension if not exists pgcrypto with schema agentage',
    `create table if not exists agentage.key (one boolean primary key default true check (one),
      k bytea not null check (octet_length(k) = 32))`,
    'revoke all on agentage.key from public',
    'insert into agentage.key (k) values (agentage.gen_random_bytes(32)) on conflict do nothing',
    `create table if not exists agentage.migrations (name text primary key, sha256 text not null,
      applied_at timestamptz not null default now())`,
    'revoke all on agentage.migrations from public',
    // The owner adds the row of its migration in the same transaction; it never changes one.
    `grant select, insert on agentage.migrations to ${ident(owner)}`,
    CALLER_FUNCTION_SQL,
    'revoke all on function agentage.caller() from public',
    `grant execute on function agentage.caller() to ${users}`,
  ];
};

// What only the estate superuser can do (lockdownSql, owns), and what the guard must hold alone.
const MISSING_SQL = `select w from (
  select 'database owner' w where (select datdba from pg_database
    where datname = current_database()) <> current_user::text::regrole
  union all select 'schema agentage' where (select nspowner from pg_namespace
    where nspname = 'agentage') <> current_user::text::regrole
  union all select 'owner of agentage.' || relname from pg_class
    where relnamespace = 'agentage'::regnamespace and relowner <> current_user::text::regrole
  union all select 'execute ' || f || ' by ' || r from unnest($1::text[]) f, unnest($2::text[]) r
    where has_function_privilege(r, f, 'execute')
  union all select 'plpgsql for ' || r from unnest($2::text[]) r
    where r <> $3 and has_language_privilege(r, 'plpgsql', 'usage')
  union all select 'agentage.key for ' || r from unnest($2::text[]) r
    where has_table_privilege(r, 'agentage.key', 'select, insert, update, delete')) m`;

// Each table of public is under the owned-table rule of caller.ts, exactly as the service applies it.
export const UNRULED_SQL = `select c.relname as w from pg_class c
  left join pg_attribute a on a.attrelid = c.oid and a.attname = 'owner' and not a.attisdropped
  left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not coalesce(
    c.relrowsecurity and c.relforcerowsecurity and a.atttypid = 'text'::regtype and a.attnotnull
    and pg_get_expr(d.adbin, d.adrelid) = 'agentage.caller()'
    and exists (select from pg_policy p where p.polrelid = c.oid
      and p.polname = 'agentage_owner' and not p.polpermissive), false)
  order by 1`;

const closed = (log: Log, what: string, names: string[]) => {
  log.error(new Error(`${what}: ${names.join(', ')}`), { store: 'data-postgres-guard' });
  return new SharedError('UNAVAILABLE', `${what}: ${names.join(', ')}`);
};

const names = async (client: pg.Client, text: string, values: unknown[] = []) =>
  (await client.query<{ w: string }>({ text, values })).rows.map((row) => row.w);

// Install, then refuse while the estate's part is missing or (rules) a table is not under the rule.
export const installGuard = async (url: string, roles: PgRoles, log: Log, rules = true) => {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.query("set search_path = pg_catalog, pg_temp; set lock_timeout = '10s'; begin");
    for (const text of guardInstallSql(roles)) await client.query(text);
    await client.query('commit');
    const users = [roles.owner, roles.app, roles.admin];
    const missing = await names(client, MISSING_SQL, [
      [...SIGNALS, ...WRITERS],
      users,
      roles.owner,
    ]);
    if (missing.length) throw closed(log, 'the estate lockdown is missing', missing);
    const unruled = rules ? await names(client, UNRULED_SQL) : [];
    if (unruled.length)
      throw closed(log, 'DATA_RULES: tables not under the owned-table rule', unruled);
  } catch (err) {
    if (err instanceof SharedError) throw err;
    log.error(err as Error, { store: 'data-postgres-guard' });
    if (pgError(err).message === LOGIN_CHANGED) throw pgError(err);
    throw new SharedError('UNAVAILABLE', 'the guard install of this database failed');
  } finally {
    await client.end().catch(() => undefined);
  }
};
