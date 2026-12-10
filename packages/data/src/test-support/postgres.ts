import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { ownedTableSql } from '@agentage/extension/internal';
import { callerFunctionSql } from '../postgres/caller.js';
import { lockdownSql } from '../postgres/lockdown.js';
import { createPgPools } from '../postgres/pools.js';

// A superuser URL of a real postgres: its roles are real non-superusers, which PGlite sessions are not.
const PG_URL = process.env['DATA_PG_URL'] ?? '';
const PG_REQUIRED = process.env['REQUIRE_DATA_POSTGRES'] === '1';
const GUARD = 'agentage_guard';
const LOGIN = 'LOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';

const urlOf = (database: string, login?: [string, string]): string => {
  const url = new URL(PG_URL);
  url.pathname = `/${database}`;
  if (login) [url.username, url.password] = login;
  return url.toString();
};

const run = async (url: string, sql: string[]): Promise<void> => {
  const client = new pg.Client(url);
  await client.connect();
  try {
    for (const text of sql) await client.query(text);
  } finally {
    await client.end();
  }
};

// The estate provision job, then data-roles (ROLES_SQL, KEY_SQL, OWNS_SQL), in short; one fixture at a time.
const cluster = (o: string, a: string, x: string) => [
  'SELECT pg_advisory_lock(7)',
  `DO $r$ BEGIN CREATE ROLE ${GUARD}; EXCEPTION WHEN duplicate_object THEN NULL; END $r$`,
  `ALTER ROLE ${GUARD} WITH ${LOGIN} PASSWORD 'g'`,
  // The kill of a call past its deadline: the guard signals app backends, the app login cannot signal it.
  `GRANT pg_signal_backend TO ${GUARD} WITH INHERIT TRUE`,
  // The control sweep reads xact_start of the app backends.
  `GRANT pg_read_all_stats TO ${GUARD} WITH INHERIT TRUE`,
  `CREATE ROLE ${o} LOGIN PASSWORD 'o'; CREATE ROLE ${a} WITH ${LOGIN} PASSWORD 'a'; CREATE ROLE ${x} WITH ${LOGIN} PASSWORD 'x'`,
  `CREATE DATABASE ${o} OWNER ${o}`,
  `REVOKE CONNECT, TEMPORARY ON DATABASE ${o} FROM PUBLIC; GRANT CONNECT ON DATABASE ${o} TO ${GUARD}, ${a}, ${x}`,
];
const inside = (o: string, a: string, x: string) => [
  `CREATE SCHEMA agentage AUTHORIZATION ${GUARD}; REVOKE ALL ON SCHEMA agentage FROM PUBLIC; GRANT USAGE ON SCHEMA agentage TO ${o}, ${a}, ${x}`,
  `CREATE EXTENSION pgcrypto WITH SCHEMA agentage; SET ROLE ${GUARD}`,
  'CREATE TABLE agentage.key (one boolean PRIMARY KEY DEFAULT true CHECK (one), k bytea NOT NULL); REVOKE ALL ON agentage.key FROM PUBLIC',
  'INSERT INTO agentage.key (k) VALUES (agentage.gen_random_bytes(32)); RESET ROLE',
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${a}, ${x}`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA public GRANT USAGE ON SEQUENCES TO ${a}, ${x}`,
  `GRANT USAGE, CREATE ON SCHEMA public TO ${o}; ALTER DATABASE ${o} OWNER TO ${GUARD}`,
  // After the move: Postgres 18 gives the old owner's ACL entry to the new owner.
  `GRANT CONNECT, TEMPORARY ON DATABASE ${o} TO ${o}`,
  ...lockdownSql(o, GUARD),
];

// One fresh database with the four roles of spec 8.1 and the owned table notes(id, body, owner).
// bare: the estate part only (no caller(), no table), as the data service finds a new database.
export const pgFixture = async (max = 5, callMs?: number, bare = false) => {
  const o = `t${randomBytes(4).toString('hex')}__s`;
  const [a, x] = [`${o}__a`, `${o}__x`];
  await run(PG_URL, cluster(o, a, x));
  await run(urlOf(o), inside(o, a, x));
  const [guard, root] = [new pg.Client(urlOf(o, [GUARD, 'g'])), new pg.Client(urlOf(o))];
  await Promise.all([guard.connect(), root.connect()]);
  const table = 'create table notes (id serial primary key, body text)';
  const ownerUrl = urlOf(o, [o, 'o']);
  if (!bare) await guard.query(callerFunctionSql('agentage'));
  if (!bare) await run(ownerUrl, [table, ownedTableSql('notes', x)]);
  const key = async () =>
    (await guard.query<{ k: Buffer }>('select k from agentage.key')).rows[0]?.k ?? Buffer.alloc(0);
  const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });
  const appUrl = urlOf(o, [a, 'a']);
  const controlUrl = () => urlOf(o, [GUARD, 'g']);
  const pools = createPgPools({ appUrl: () => appUrl, controlUrl, key, log, max, callMs });
  // The superuser view of the database, to check what a call left behind.
  const sql = async (text: string, params?: unknown[]) => (await root.query(text, params)).rows;
  const drop = async () => {
    await Promise.all([pools.end(), guard.end(), root.end()]);
    await run(PG_URL, [`DROP DATABASE ${o} WITH (FORCE)`, `DROP ROLE ${a}, ${x}, ${o}`]);
  };
  const target = { service: o, database: o };
  return { pools, target, owner: o, app: a, appUrl, ownerUrl, controlUrl, sql, drop };
};
export type PgFixture = Awaited<ReturnType<typeof pgFixture>>;

// Off: a loud skip on a laptop, red in CI; on: at least min tests ran, else red (the MIN_EXECUTED rule).
export const livePg = (min: number): boolean => {
  if (!PG_URL && PG_REQUIRED) throw new Error('REQUIRE_DATA_POSTGRES=1 but DATA_PG_URL is not set');
  if (!PG_URL) console.warn('SKIPPED: the data postgres tests need DATA_PG_URL (a superuser URL)');
  let ran = 0;
  afterEach(() => void ran++);
  afterAll(() => {
    if (PG_REQUIRED && ran < min) throw new Error(`${ran} postgres tests ran, under ${min}`);
  });
  return Boolean(PG_URL);
};
