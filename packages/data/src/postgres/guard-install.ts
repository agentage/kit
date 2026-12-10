import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { type Log, SharedError } from '@agentage/extension/internal';
import { GUARD_LOGIN, type PgRoles } from '../pg-logins.js';
import { ownedTableSql } from '@agentage/extension/internal';
import { callerFunctionSql } from './caller.js';
import { catalogFindings, RULE_REF, trustedSql } from './check.js';
import { LOGIN_CHANGED, pgError } from './pools.js';

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

// Run as agentage_guard in one transaction: the guard owns the database, so it may make all of these.
const baseSql = ({ owner, app, admin }: PgRoles): string[] => [
  'select pg_catalog.pg_advisory_xact_lock(7101)',
  'create schema if not exists agentage',
  'revoke all on schema agentage from public',
  `grant usage on schema agentage to ${[owner, app, admin].map(ident).join(', ')}`,
  // An existing pgcrypto stays where it is; cryptoOf checks its functions before caller() binds them.
  'create extension if not exists pgcrypto with schema agentage',
  `create table if not exists agentage.key (one boolean primary key default true check (one),
      k bytea not null check (octet_length(k) = 32))`,
  'revoke all on agentage.key from public',
  `create table if not exists agentage.migrations (name text primary key, sha256 text not null,
      applied_at timestamptz not null default now())`,
  // The guard writes the ledger: a file of the owner cannot add or change a row.
  `revoke all on agentage.migrations from public, ${ident(owner)}`,
  `grant select on agentage.migrations to ${ident(owner)}`,
];

const callerSql = ({ owner, app, admin }: PgRoles, crypto: string): string[] => [
  callerFunctionSql(crypto),
  'revoke all on function agentage.caller() from public',
  `grant execute on function agentage.caller() to ${[owner, app, admin].map(ident).join(', ')}`,
  `create table if not exists agentage.${RULE_REF} ()`,
  `revoke all on agentage.${RULE_REF} from public`,
  ownedTableSql(RULE_REF, admin, { schema: 'agentage' }),
];

const CRYPTO_SQL = `select n.nspname as s, array(select sig from pg_catalog.unnest($1::text[]) sig
    where not coalesce(${trustedSql(`pg_catalog.to_regprocedure(pg_catalog.quote_ident(n.nspname) || '.' || sig)`, `(select oid from pg_catalog.pg_roles where rolname = $2)`)}, false)) as bad
  from pg_catalog.pg_extension x join pg_catalog.pg_namespace n on n.oid = x.extnamespace
  where x.extname = 'pgcrypto'`;
const CRYPTO_USED = ['digest(text, text)', 'hmac(bytea, bytea, text)'];

// The details go to one log line; the caller gets no names of the database's objects.
const closed = (log: Log, what: string, names: string[]) => {
  log.error(new Error(`${what}: ${names.join(', ')}`), { store: 'data-postgres-guard' });
  return new SharedError('UNAVAILABLE', `DATA_RULES: ${what}`);
};

// The schema of pgcrypto, when every function caller() uses is the extension's own.
const cryptoOf = async (client: pg.Client, log: Log) => {
  const { rows } = await client.query<{ s: string; bad: string[] }>({
    text: CRYPTO_SQL,
    values: [CRYPTO_USED, GUARD_LOGIN],
  });
  const found = rows[0];
  if (!found || found.bad.length) throw closed(log, 'pgcrypto is not trusted', found?.bad ?? []);
  return found.s;
};

// A short guard connection; the pinned path keeps objects the owner plants in public out of every name.
const guardClient = async (url: string) => {
  const options = '-c search_path=pg_catalog,pg_temp -c lock_timeout=10s';
  const timeouts = {
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    query_timeout: 15_000,
  };
  const client = new pg.Client({ connectionString: url, ...timeouts, options });
  client.on('error', () => undefined);
  await client.connect();
  return client;
};

const failed = (log: Log, err: unknown) => {
  if (err instanceof SharedError) return err;
  log.error(err as Error, { store: 'data-postgres-guard' });
  if (pgError(err).message === LOGIN_CHANGED) return pgError(err);
  return new SharedError('UNAVAILABLE', 'the guard check of this database failed');
};

// As a short guard connection: the one check (rules) or only the estate part, before a migrate.
const asGuard = async (url: string, log: Log, work: (c: pg.Client) => Promise<void>) => {
  const client = await guardClient(url).catch((err: unknown) => Promise.reject(failed(log, err)));
  try {
    await work(client);
  } catch (err) {
    throw failed(log, err);
  } finally {
    await client.end().catch(() => undefined);
  }
};

const refuseFindings = async (client: pg.Client, roles: PgRoles, log: Log, rules: boolean) => {
  const found = await catalogFindings(client, roles);
  const named = rules ? found : found.filter((w) => !/ is not under the rule| grants of /.test(w));
  if (named.length) throw closed(log, 'the database fails its catalog check', named);
};

// Install once, then the one check; rules false (before a migrate) skips the table rule it will apply.
export const installGuard = (url: string, roles: PgRoles, log: Log, rules = true) =>
  asGuard(url, log, async (client) => {
    await client.query('begin');
    for (const text of baseSql(roles)) await client.query(text);
    const key = 'insert into agentage.key (k) values ($1) on conflict do nothing';
    await client.query({ text: key, values: [randomBytes(32)] });
    for (const text of callerSql(roles, await cryptoOf(client, log))) await client.query(text);
    await client.query('commit');
    await refuseFindings(client, roles, log, rules);
  });

// The check again, with no install: the owner login can change the catalog at any time.
export const verifyGuard = (url: string, roles: PgRoles, log: Log) =>
  asGuard(url, log, (client) => refuseFindings(client, roles, log, true));
