import type pg from 'pg';
import { SharedError } from '@agentage/extension/internal';
import { BIND_SQL, CALLER_SETTING, signCaller } from './caller.js';
import { cappedQuery, type PgQuery } from './capped-query.js';
import { type Control } from './control.js';

export type PgMode = 'read' | 'write';

const outside = () => new SharedError('NO_TRANSACTION', 'The data service owns the transaction');
// COMMIT AND CHAIN leaves the connection in a transaction (status T), but a new one: its tag tells.
const CONTROL_TAGS = new Set([
  'BEGIN',
  'START',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'PREPARE',
]);
const STILL = `select ${BIND_SQL} as bind, current_setting('transaction_read_only') as ro`;

// Spec 8.2 step 1 in one message (BEGIN, then the bind); step 2 the signed value as a parameter.
export const bind = async (client: pg.PoolClient, key: Uint8Array, sub: string, mode: PgMode) => {
  const open = mode === 'read' ? 'begin read only' : 'begin';
  const results = (await client.query(`${open}; select ${BIND_SQL} as bind`)) as unknown;
  const row = (results as pg.QueryResult<{ bind: string }>[])[1]?.rows[0];
  const value = signCaller(key, sub, row?.bind ?? '');
  const set = { text: `select set_config('${CALLER_SETTING}', $1, true)`, values: [value] };
  await client.query({ ...set, queryMode: 'extended' } as pg.QueryConfig);
  return row?.bind ?? '';
};

// After each statement, whatever its text: still inside the transaction this call opened.
const guarded =
  (client: pg.PoolClient, over: () => void): PgQuery =>
  async (text, params, keep = true) => {
    const result = await cappedQuery(client, [text, params ?? [], keep], over);
    if (client.getTransactionStatus() !== 'T' || CONTROL_TAGS.has(result.command)) throw outside();
    return result;
  };

// Before COMMIT: the same transaction (pid and now()) and, for a read call, still read only.
export const stillBound = async (client: pg.PoolClient, bound: string, mode: PgMode) => {
  const { rows } = await client.query<{ bind: string; ro: string }>(STILL);
  if (rows[0]?.bind !== bound || (mode === 'read' && rows[0]?.ro !== 'on')) throw outside();
};

type CallState = { backend: { pid: number; login: string }; killed?: Promise<void>; seen?: Error };

// After COMMIT, DISCARD ALL; on an error ROLLBACK; a client that may still run a query is killed first.
const finisher = (client: pg.PoolClient, control: Control, state: CallState) => {
  const note = (err: Error) => void (state.seen = err);
  client.on('error', note);
  return async (failed: boolean, timer: NodeJS.Timeout): Promise<void> => {
    // A killed call returns only once its backend is gone, so its locks are free.
    if (state.killed) await state.killed;
    const bad = state.killed
      ? true
      : await client.query(failed ? 'rollback' : 'discard all').then(
          () => state.seen,
          (e: unknown) => e as Error
        );
    if (bad && !state.killed) await control.kill(state.backend);
    clearTimeout(timer);
    client.removeListener('error', note);
    client.release(failed || Boolean(bad));
  };
};

// Spec 3.5 as one deadline for the whole call: SQL text can lift statement_timeout, not this kill.
export const openCall = (client: pg.PoolClient, control: Control, ms: number) => {
  const pid = (client as unknown as { processID: number }).processID;
  const state: CallState = { backend: { pid, login: client.user ?? '' } };
  const finish = finisher(client, control, state);
  const timer = setTimeout(() => {
    state.killed = control.kill(state.backend).finally(() => client.connection.stream.destroy());
  }, ms);
  return {
    query: guarded(client, () => void control.cancel(state.backend)),
    killed: () => state.killed !== undefined,
    finish: (failed: boolean) => finish(failed, timer),
  };
};
