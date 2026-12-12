import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import { cappedRows, dbError } from './db-run.js';
import { noAdmin } from './database-path.js';
import { batchStep, plainStatement } from './sql-text.js';
import {
  type Database,
  type DatabaseMode,
  type SqlParams,
  type SqlStep,
} from '../shared/shared.types.js';

export interface DatabaseHandle extends Database {
  close(): void;
}

type Bound = (stmt: StatementSync, params?: SqlParams) => unknown;

const call =
  (method: 'iterate' | 'get' | 'run'): Bound =>
  (stmt, params) => {
    if (params === undefined) return stmt[method]();
    if (Array.isArray(params)) return stmt[method](...(params as SQLInputValue[]));
    return stmt[method](params as Record<string, SQLInputValue>);
  };

const SAFE = [BigInt(Number.MIN_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER)] as const;

// Read as bigint, so an integer past 2^53 is no ERR_OUT_OF_RANGE (BAD_SQL); a safe one stays a number.
const readable = (stmt: StatementSync): StatementSync => (stmt.setReadBigInts(true), stmt);
const plain = <T>(row: T): T => {
  const cells = row as Record<string, unknown> | undefined;
  for (const key in cells) {
    const cell = cells[key];
    if (typeof cell === 'bigint' && cell >= SAFE[0] && cell <= SAFE[1]) cells[key] = Number(cell);
  }
  return row;
};

const ITERATE = call('iterate');
const ALL: Bound = (stmt, params) =>
  cappedRows(ITERATE(readable(stmt), params) as Iterable<unknown>).map(plain);
const GET_ROW = call('get');
const GET: Bound = (stmt, params) => plain(GET_ROW(readable(stmt), params));
const RUN = call('run');

const changesOf = (result: unknown) => {
  const { changes, lastInsertRowid } = result as {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
  return { changes: Number(changes), lastInsertRowid: Number(lastInsertRowid) };
};

// One statement, never transaction control; migrations run their files through exec, not here.
const prepared = (db: DatabaseSync, sql: string): StatementSync => {
  plainStatement(sql);
  return db.prepare(sql);
};

// Sync in one tick: no other call runs between BEGIN and COMMIT.
const transaction = (db: DatabaseSync, mode: DatabaseMode, steps: SqlStep[]): void => {
  for (const step of steps) batchStep(step.sql);
  db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE');
  try {
    for (const step of steps) RUN(db.prepare(step.sql), step.params);
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
};

const guard = <T>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(dbError(err));
  }
};

// The async Database over one sync handle, the same shape a host serves over IPC.
export const databaseOf = (db: DatabaseSync, mode: DatabaseMode): DatabaseHandle => ({
  mode,
  admin: noAdmin(),
  all: <Row>(sql: string, params?: SqlParams) =>
    guard(() => ALL(prepared(db, sql), params) as Row[]),
  get: <Row>(sql: string, params?: SqlParams) =>
    guard(() => GET(prepared(db, sql), params) as Row | undefined),
  run: (sql: string, params?: SqlParams) => guard(() => changesOf(RUN(prepared(db, sql), params))),
  batch: (steps: SqlStep[]) => guard(() => transaction(db, mode, steps)),
  close: () => db.close(),
});
