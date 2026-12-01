import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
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
  (method: 'all' | 'get' | 'run'): Bound =>
  (stmt, params) => {
    if (params === undefined) return stmt[method]();
    if (Array.isArray(params)) return stmt[method](...(params as SQLInputValue[]));
    return stmt[method](params as Record<string, SQLInputValue>);
  };

const ALL = call('all');
const GET = call('get');
const RUN = call('run');

const changesOf = (result: unknown) => {
  const { changes, lastInsertRowid } = result as {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
  return { changes: Number(changes), lastInsertRowid: Number(lastInsertRowid) };
};

// Sync in one tick: no other call runs between BEGIN and COMMIT.
const transaction = (db: DatabaseSync, mode: DatabaseMode, steps: SqlStep[]): void => {
  db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE');
  try {
    for (const step of steps) RUN(db.prepare(step.sql), step.params);
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
};

// The async Database over one sync handle, the same shape a host serves over IPC.
export const databaseOf = (db: DatabaseSync, mode: DatabaseMode): DatabaseHandle => ({
  mode,
  all: async <Row>(sql: string, params?: SqlParams) => ALL(db.prepare(sql), params) as Row[],
  get: async <Row>(sql: string, params?: SqlParams) =>
    GET(db.prepare(sql), params) as Row | undefined,
  run: async (sql: string, params?: SqlParams) => changesOf(RUN(db.prepare(sql), params)),
  batch: async (steps: SqlStep[]) => transaction(db, mode, steps),
  close: () => db.close(),
});
