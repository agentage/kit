// The handle of a local postgres database: the answers and the refusals of the cloud, in the process that
// opens it. One connection serves the calls one at a time; openPrepared makes the database and the session.
import { SharedError } from '../shared/shared-error.js';
import { type SqlParams, type SqlStep } from '../shared/shared.types.js';
import { LOCAL_USER, noAdmin } from './database-path.js';
import { cappedRows, type DbCall } from './db-run.js';
import { PARSERS, TEXT } from './pg-parsers.js';
import { CALLER_SETTING } from './pg-rule.js';
import { pgErrorOf, type PgQuery, type PgRow, runStatement } from './pg-statement.js';
import {
  openPrepared,
  type Parsers,
  type Pglite,
  type PgliteInput,
  type Prepared,
  type Runner,
} from './pglite-prepare.js';
import { type DatabaseHandle } from './sqlite-database.js';

export type { PgliteInput } from './pglite-prepare.js';

// The handle of the database process: close() starts the end of PGlite, closed ends with it.
export interface PgliteHandle extends DatabaseHandle {
  readonly closed: Promise<void>;
}

const BYTEA = 17;

// The reply types of the cloud: bool and numbers by the kit's parsers, bytea by the driver, the rest the
// postgres text.
const parsersOf = async (db: Runner): Promise<Parsers> => {
  const types = await db.query<{ oid: number }>(
    "select oid::int as oid from pg_catalog.pg_type where typtype = 'b'"
  );
  const parsers: Parsers = {};
  for (const { oid } of types.rows) if (oid !== BYTEA) parsers[oid] = PARSERS[oid] ?? TEXT;
  return parsers;
};

// The caller setting after each statement: the same one, and a read call still read only.
const SAME = `select current_setting('${CALLER_SETTING}', true) = $1 as same`;
const SAME_READ = `select current_setting('${CALLER_SETTING}', true) = $1
  and current_setting('transaction_read_only') = 'on' as same`;

const queryOf =
  (tx: Runner, parsers: Parsers, user: string, read: boolean): PgQuery =>
  async (text, params = [], keep = true) => {
    const done = await tx.query<PgRow>(text, params, { parsers });
    const same = (await tx.query<{ same: boolean }>(read ? SAME_READ : SAME, [user], { parsers }))
      .rows[0]?.same;
    // A statement that changed the caller or lifted read only would answer or write as another user.
    if (!same)
      throw new SharedError(
        'NO_TRANSACTION',
        'the host owns the transaction: the caller cannot change'
      );
    return {
      rows: keep ? (cappedRows(done.rows) as PgRow[]) : [],
      rowCount: done.rowCount ?? null,
      command: done.command ?? '',
    };
  };

// The call of the cloud: one transaction, read only for a read handle, the caller bound before the statements.
const inCall = async (
  db: Pglite,
  parsers: Parsers,
  read: boolean,
  user: string,
  fn: (query: PgQuery) => Promise<unknown>
) => {
  try {
    return await db.transaction(async (tx) => {
      if (read) await tx.query('set transaction read only');
      await tx.query(`select set_config('${CALLER_SETTING}', $1, true)`, [user]);
      return fn(queryOf(tx, parsers, user, read));
    });
  } catch (err) {
    throw pgErrorOf(err);
  } finally {
    // The statement check prepares by name: no name of this call meets the next one.
    await db.exec('deallocate all').catch(() => undefined);
  }
};

const handleOf = (prepared: Prepared, parsers: Parsers, input: PgliteInput): PgliteHandle => {
  const read = input.mode === 'read';
  const user = input.user ?? LOCAL_USER;
  let tail: Promise<unknown> = Promise.resolve();
  // One connection: each call runs alone, so no prepared name and no caller setting of another reaches it.
  const alone = (call: DbCall): Promise<unknown> => {
    const next = tail.then(() =>
      inCall(prepared.db, parsers, read, user, (q) => runStatement(q, call))
    );
    tail = next.catch(() => undefined);
    return next;
  };
  let end: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => (end = resolve));
  return {
    mode: input.mode,
    admin: noAdmin(input.name),
    all: <Row = Record<string, unknown>>(sql: string, params?: SqlParams) =>
      alone({ op: 'all', sql, params }) as Promise<Row[]>,
    get: async <Row = Record<string, unknown>>(sql: string, params?: SqlParams) =>
      ((await alone({ op: 'get', sql, params })) as Row | null) ?? undefined,
    // Postgres answers { changes } only, as the cloud does: RETURNING gives the id.
    run: async (sql, params: SqlParams | undefined) => ({
      lastInsertRowid: 0,
      ...((await alone({ op: 'run', sql, params })) as { changes: number }),
    }),
    batch: async (steps: SqlStep[]) => void (await alone({ op: 'batch', steps })),
    close: () => void prepared.end().then(end, end),
    closed,
  };
};

export const openPgliteDatabase = async (input: PgliteInput): Promise<PgliteHandle> => {
  const prepared = await openPrepared(input);
  try {
    return handleOf(prepared, await parsersOf(prepared.db), input);
  } catch (err) {
    await prepared.end();
    throw err;
  }
};
