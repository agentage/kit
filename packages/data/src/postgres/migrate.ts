import { createHash } from 'node:crypto';
import pg from 'pg';
import { fail, SharedError } from '@agentage/extension/internal';
import { type PgLogin, type PgRoles } from '../pg-logins.js';
import { BIND_SQL } from './caller.js';
import { catalogFindings } from './check.js';
import { ownTables } from './own-tables.js';
import { LOGIN_CHANGED, pgError } from './pools.js';

export type MigrationFile = { name: string; sql: string };
export type Migrated = { applied: string[]; version: string | null };

// One file is one DO statement: both caps are armed before it runs, so a SET inside cannot lift them.
export const MIGRATE_MS = 300_000;
const SETTING = 'agentage.migration';
// EXECUTE refuses COMMIT, ROLLBACK, SAVEPOINT and COPY from the client: the file cannot leave the transaction.
const RUN = `do $m$ begin execute pg_catalog.current_setting('${SETTING}'); end $m$`;
const SAME = `select ${BIND_SQL} = $1 and current_user = session_user as same`;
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

// One file in one transaction as the owner: the file, the rule on every table, the one check; left open.
const applyOne = async (client: pg.Client, roles: PgRoles, { sql }: MigrationFile) => {
  await client.query('begin');
  const bind = (await client.query<{ b: string }>(`select ${BIND_SQL} as b`)).rows[0]?.b;
  await client.query({
    text: `select pg_catalog.set_config('${SETTING}', $1, true), pg_catalog.set_config('search_path', '"$user", public', true)`,
    values: [sql],
  });
  await client.query(RUN);
  // The file may lift the caps; the service's own statements run under the startup ones again.
  await client.query(
    'set local search_path = pg_catalog, pg_temp; reset statement_timeout; reset lock_timeout'
  );
  const same = await client.query<{ same: boolean }>({ text: SAME, values: [bind] });
  if (client.getTransactionStatus() !== 'T' || !same.rows[0]?.same)
    throw refused('the migration changed its role or left its transaction');
  await ownTables(client, roles);
  const found = await catalogFindings(client, roles);
  if (found.length) throw refused(`not allowed: ${found.join(', ')}`);
};

// A lock that is not obtained (55P03) is BUSY, not a fault of the file or of the server.
const mapped = (err: unknown) =>
  (err as { code?: unknown } | null)?.code === '55P03'
    ? new SharedError('BUSY', 'another migration or session holds the database lock')
    : pgError(err);

// A rejected owner password keeps its message, so the caller reads the logins again.
const named = (name: string, err: unknown) => {
  const e = mapped(err);
  return e.message === LOGIN_CHANGED
    ? e
    : new SharedError(e.code, `migration ${name}: ${e.message}`);
};

// Pinned at the start, so a role default of the owner (search_path) cannot change what the service runs.
const PINNED = '-c search_path=pg_catalog,pg_temp';
const LEDGER = 'insert into agentage.migrations (name, sha256) values ($1, $2)';

const ownerClient = (url: string, ms: number) => {
  const options = `${PINNED} -c statement_timeout=${ms} -c transaction_timeout=${ms + 1000} -c lock_timeout=10s`;
  const config = { connectionString: url, connectionTimeoutMillis: 5_000, options };
  const client = new pg.Client({ ...config, query_timeout: ms + 5_000 });
  client.on('error', () => undefined);
  return client;
};

// A new owner connection per file (no session state carries over); the guard commits the ledger row last.
const applyFile = async (login: PgLogin, guard: pg.Client, file: MigrationFile, ms: number) => {
  const owner = ownerClient(login.ownerUrl, ms);
  try {
    await owner.connect();
    await applyOne(owner, login.roles, file);
    await guard.query('begin');
    await guard.query({ text: LEDGER, values: [file.name, shaOf(file.sql)] });
    await owner.query('commit');
    await guard.query('commit');
  } catch (err) {
    await guard.query('rollback').catch(() => undefined);
    throw named(file.name, err);
  } finally {
    await owner.end().catch(() => undefined);
  }
};

// The guard connection holds the session lock and writes the ledger; query_timeout ends a silent one.
const guardOf = (url: string) => {
  const options = `${PINNED} -c lock_timeout=10s`;
  const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 15_000 };
  const guard = new pg.Client({ connectionString: url, ...timeouts, options });
  guard.on('error', () => undefined);
  return guard;
};

// The lock and the ledger read: a busy lock or a lost connection is a typed error.
const ledgerOf = async (guard: pg.Client): Promise<Map<string, string>> => {
  try {
    await guard.connect();
    await guard.query('select pg_catalog.pg_advisory_lock(7102)');
    const read = await guard.query<{ name: string; sha256: string }>(
      'select name, sha256 from agentage.migrations'
    );
    return new Map(read.rows.map((r) => [r.name, r.sha256]));
  } catch (err) {
    throw mapped(err);
  }
};

// One run at a time for each database.
export const migratePg = async (login: PgLogin, files: MigrationFile[], ms = MIGRATE_MS) => {
  const guard = guardOf(login.controlUrl);
  try {
    const done = await ledgerOf(guard);
    const pending = pendingOf(files, done);
    for (const file of pending) await applyFile(login, guard, file, ms);
    const all = [...done.keys(), ...pending.map((f) => f.name)].sort();
    return { applied: pending.map((f) => f.name), version: all.at(-1) ?? null } as Migrated;
  } finally {
    await guard.end().catch(() => undefined);
  }
};
