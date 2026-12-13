import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type CheckInput, type CheckRule, type Finding } from '../check.js';
import { SQL_RULES } from './data-sql.js';
import { userColumns } from './data-user.js';
import { statements, tokenize } from './sql-tokens.js';

type Dialect = 'postgres' | 'sqlite';

const sqlIn = async (dir: string, at: string): Promise<string[]> => {
  const entries = await readdir(join(dir, at), { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && e.name.endsWith('.sql')).map((e) => `${at}/${e.name}`);
};

// migrations/*.sql and migrations/postgres/<name>/*.sql run on postgres; migrations/sqlite/<name>/*.sql
// on a SQLite database.
const named = (dir: string, engine: Dialect): Promise<string[]> =>
  readdir(join(dir, `migrations/${engine}`))
    .catch(() => [] as string[])
    .then((names) => Promise.all(names.map((name) => sqlIn(dir, `migrations/${engine}/${name}`))))
    .then((lists) => lists.flat());

const migrationFiles = async (dir: string): Promise<Array<[string, Dialect]>> => [
  ...(await sqlIn(dir, 'migrations')).map((f): [string, Dialect] => [f, 'postgres']),
  ...(await named(dir, 'postgres')).map((f): [string, Dialect] => [f, 'postgres']),
  ...(await named(dir, 'sqlite')).map((f): [string, Dialect] => [f, 'sqlite']),
];

export const sqlFindings = (file: string, sql: string, dialect: Dialect): Finding[] =>
  statements(tokenize(sql)).flatMap((statement) =>
    SQL_RULES.filter((rule) => rule.dialect === 'both' || rule.dialect === dialect).flatMap(
      (rule) => {
        const hit = rule.at(statement);
        const warning = rule.warning ? { warning: true as const } : {};
        return hit
          ? [{ file, line: hit.line, problem: `${rule.id}: ${rule.message}`, ...warning }]
          : [];
      }
    )
  );

// A global database holds data that every user sees: only its owner extension writes it.
const globalWrite = ({ pkg }: CheckInput): Finding[] =>
  Object.entries(pkg.agentage?.databases ?? {})
    .filter(([, entry]) => entry.global === true && entry.share === 'write')
    .map(([name]) => ({
      file: 'package.json',
      problem: `data-global-write: database ${name} is global with share write: only its owner extension writes global data; use share read`,
    }));

// After the platform data cut (stage 16 of the user-owned data plan) this is an error.
const STORE_USER = (table: string, column: string) =>
  `data-store-user: table ${table} has the column ${column}, which names a user: user data goes to a database of users (ctx.db), never the shared store. A warning now; it becomes an error after the platform data cut. Host data (an audit row): add "hostData": { "${table}": "<why>" } to agentage`;
const GLOBAL_USER = (name: string, table: string, column: string) =>
  `data-global-user: global database ${name}, table ${table} has the column ${column}, which names a user: a global database holds map data of the extension only, never user content`;

const userFindings = (file: string, sql: string, problem: (t: string, c: string) => string) =>
  userColumns(sql).map(({ table, column, line }) => ({
    file,
    line,
    table,
    problem: problem(table, column),
    warning: true as const,
  }));

type Found = Finding & { table: string; store: boolean };

// migrations/*.sql is the store; migrations/<engine>/<name>/ is the database <name>.
const userData = (input: CheckInput, file: string, sql: string): Found[] => {
  const name = /^migrations\/(?:postgres|sqlite)\/([^/]+)\//.exec(file)?.[1];
  if (!name) return userFindings(file, sql, STORE_USER).map((f) => ({ ...f, store: true }));
  if (input.pkg.agentage?.databases?.[name]?.global !== true) return [];
  const found = userFindings(file, sql, (t, c) => GLOBAL_USER(name, t, c));
  return found.map((f) => ({ ...f, store: false }));
};

// hostData allows a store table; an entry that matches no such table is stale and named.
const allowedOf = (input: CheckInput, found: Found[]): Finding[] => {
  const allowed = input.pkg.agentage?.hostData ?? {};
  const kept = found
    .filter((f) => !(f.store && Object.hasOwn(allowed, f.table)))
    .map(({ table: _t, store: _s, ...f }) => f);
  const used = new Set(found.filter((f) => f.store).map((f) => f.table));
  const stale = Object.keys(allowed)
    .filter((table) => !used.has(table))
    .map((table) => ({
      file: 'package.json',
      problem: `data-store-user: hostData names table ${table}, but no store migration gives it a user column: remove the entry`,
      warning: true as const,
    }));
  return [...kept, ...stale];
};

// An early warning from the text of the migrations; the runtime checks of the data service are the boundary.
export const data: CheckRule = {
  name: 'data',
  run: async (input) => {
    const files = await migrationFiles(input.dir);
    const read = files.map(async ([file, dialect]) => {
      const sql = await readFile(join(input.dir, file), 'utf8');
      return { sql: sqlFindings(file, sql, dialect), user: userData(input, file, sql) };
    });
    const all = await Promise.all(read);
    const users = allowedOf(
      input,
      all.flatMap((r) => r.user)
    );
    return [...globalWrite(input), ...all.flatMap((r) => r.sql), ...users];
  },
};
