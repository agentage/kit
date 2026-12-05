import { createHash } from 'node:crypto';
import pg from 'pg';
import { fail, SharedError } from '@agentage/extension/internal';
import { type PgLogin, type PgRoles } from '../pg-logins.js';
import { BIND_SQL, ownedTableSql } from './caller.js';
import { UNRULED_SQL } from './guard-install.js';
import { pgError } from './pools.js';

export type MigrationFile = { name: string; sql: string };
export type Migrated = { applied: string[]; version: string | null };

// One file is one DO statement: both caps are armed before it runs, so a SET inside cannot lift them.
export const MIGRATE_MS = 300_000;
const SETTING = 'agentage.migration';
// EXECUTE refuses COMMIT, ROLLBACK, SAVEPOINT and COPY from the client: the file cannot leave the transaction.
const RUN = `do $m$ begin execute pg_catalog.current_setting('${SETTING}'); end $m$`;
const SAME = `select ${BIND_SQL} = $1 and current_user = session_user as same`;
const TABLES = `select c.relname, a.atttypid is not null and a.atttypid <> 'text'::regtype as wrong
  from pg_class c left join pg_attribute a on a.attrelid = c.oid and a.attname = 'owner'
    and not a.attisdropped
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`;
const SEQUENCES = `select relname from pg_class where relnamespace = 'public'::regnamespace
  and relkind = 'S' order by 1`;

// A definer function runs as the owner (who may lift FORCE); a policy of the author may call code on every row.
const FOREIGN = `select 'function ' || proname as w from pg_proc
  where pronamespace = 'public'::regnamespace and prosecdef
  union all select 'policy ' || polname || ' on ' || relname from pg_policy p
  join pg_class c on c.oid = p.polrelid where c.relnamespace = 'public'::regnamespace
    and polname not in ('agentage_owner', 'agentage_all')
  union all (${UNRULED_SQL.replace('as w', "|| ' not under the rule' as w")})`;

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const shaOf = (sql: string) => createHash('sha256').update(sql, 'utf8').digest('hex');
const refused = (message: string) => new SharedError('BAD_SQL', message);

// An applied file keeps its hash; a new file sorts after every applied one.
export const pendingOf = (files: MigrationFile[], done: Map<string, string>): MigrationFile[] => {
  const last = [...done.keys()].sort().at(-1) ?? '';
  const pending = [...files].sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { name, sql } of pending) {
    const held = done.get(name);
    if (held !== undefined && held !== shaOf(sql))
      throw fail('CONFLICT', `migration ${name} changed after it was applied`);
    if (held === undefined && name < last)
      throw fail('CONFLICT', `migration ${name} sorts before the applied ${last}`);
  }
  return pending.filter((f) => !done.has(f.name));
};

// Every table of public under the owned-table rule; app and admin get DML and no more.
const ownTables = async (client: pg.Client, { app, admin }: PgRoles) => {
  const { rows } = await client.query<{ relname: string; wrong: boolean }>(TABLES);
  const bad = rows.find((r) => r.wrong);
  if (bad) throw refused(`table ${bad.relname}: column owner is the service's own: text or none`);
  const users = `${ident(app)}, ${ident(admin)}`;
  for (const { relname } of rows) {
    const t = `public.${ident(relname)}`;
    await client.query(ownedTableSql(relname, admin));
    await client.query(`revoke all on ${t} from public, ${users}`);
    await client.query(`grant select, insert, update, delete on ${t} to ${users}`);
  }
  for (const { relname } of (await client.query<{ relname: string }>(SEQUENCES)).rows) {
    const s = `public.${ident(relname)}`;
    await client.query(
      `revoke all on sequence ${s} from public, ${users}; grant usage on sequence ${s} to ${users}`
    );
  }
};

// One file in one transaction as the owner: the file, the rule on every table, the check, the ledger row.
const applyOne = async (client: pg.Client, roles: PgRoles, { name, sql }: MigrationFile) => {
  await client.query('begin');
  const bind = (await client.query<{ b: string }>(`select ${BIND_SQL} as b`)).rows[0]?.b;
  await client.query({
    text: `select pg_catalog.set_config('${SETTING}', $1, true)`,
    values: [sql],
  });
  await client.query(RUN);
  await client.query('set local search_path = pg_catalog, pg_temp');
  const same = await client.query<{ same: boolean }>({ text: SAME, values: [bind] });
  if (client.getTransactionStatus() !== 'T' || !same.rows[0]?.same)
    throw refused('the migration changed its role or left its transaction');
  await ownTables(client, roles);
  const found = (await client.query<{ w: string }>(FOREIGN)).rows.map((r) => r.w);
  if (found.length) throw refused(`not allowed: ${found.join(', ')}`);
  const row = { text: 'insert into agentage.migrations (name, sha256) values ($1, $2)' };
  await client.query({ ...row, values: [name, shaOf(sql)] });
  await client.query('commit');
};

const named = (name: string, err: unknown) => {
  const e = pgError(err);
  return new SharedError(e.code, `migration ${name}: ${e.message}`);
};

// As the owner login, one run at a time for each database (a session lock); pending files in name order.
export const migratePg = async (login: PgLogin, files: MigrationFile[], ms = MIGRATE_MS) => {
  const options = `-c statement_timeout=${ms} -c transaction_timeout=${ms + 1000} -c lock_timeout=10s`;
  const config = { connectionString: login.ownerUrl, connectionTimeoutMillis: 5_000, options };
  const client = new pg.Client({ ...config, query_timeout: ms + 5_000 });
  client.on('error', () => undefined);
  try {
    await client.connect().catch((err: unknown) => Promise.reject(pgError(err)));
    await client.query('select pg_catalog.pg_advisory_lock(7102)');
    const read = await client.query<{ name: string; sha256: string }>(
      'select name, sha256 from agentage.migrations'
    );
    const done = new Map(read.rows.map((r) => [r.name, r.sha256]));
    const pending = pendingOf(files, done);
    for (const file of pending)
      await applyOne(client, login.roles, file).catch((err: unknown) => {
        throw named(file.name, err);
      });
    const all = [...done.keys(), ...pending.map((f) => f.name)].sort();
    return { applied: pending.map((f) => f.name), version: all.at(-1) ?? null } as Migrated;
  } finally {
    await client.end().catch(() => undefined);
  }
};
