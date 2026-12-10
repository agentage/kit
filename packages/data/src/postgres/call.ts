import type pg from 'pg';
import { SharedError } from '@agentage/extension/internal';
import { CALLER_SETTING, type PgQuery } from '@agentage/extension/internal';
import { BIND_SQL, signCaller } from './caller.js';
import { cappedQuery } from './capped-query.js';
import { type Backend, type Control } from './control.js';
import { onOversize } from './wire.js';

export type PgMode = 'read' | 'write';
type Listener = (err: Error) => void;

const outside = () => new SharedError('NO_TRANSACTION', 'The data service owns the transaction');
// PREPARE TRANSACTION leaves no transaction (the status check); the statement check runs PREPARE.
// COMMIT AND CHAIN leaves the connection in a transaction (status T), but a new one: its tag tells.
const CONTROL_TAGS = new Set(['BEGIN', 'START', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE']);
const STARTED = '(select backend_start::text from pg_stat_activity where pid = pg_backend_pid())';
const STILL = `select ${BIND_SQL} as bind, current_setting('transaction_read_only') as ro`;

// Spec 8.2 step 1 in one message (BEGIN, then the bind); step 2 the signed value as a parameter.
export const bind = async (
  client: pg.PoolClient,
  [key, sub, mode]: [Uint8Array, string, PgMode],
  backend: Backend
) => {
  const open = mode === 'read' ? 'begin read only' : 'begin';
  const results = (await client.query(
    `${open}; select ${BIND_SQL} as bind, ${STARTED} as started`
  )) as unknown;
  const row = (results as pg.QueryResult<{ bind: string; started: string }>[])[1]?.rows[0];
  backend.started = row?.started;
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

type Stop = { why: 'time' | 'large' | 'broken'; first: Promise<boolean>; gone: Promise<void> };
type CallState = { backend: Backend; stop?: Stop; seen?: Error };

// The first kill attempt answers the call; on a lost control the retries go on, and the slot stays taken.
const stopBackend = (control: Control, b: Backend, why: Stop['why']): Stop => {
  const first = control.kill(b);
  const gone = first.then(async (ok) => {
    while (!ok) ok = await control.recovered().then(() => control.kill(b));
  });
  gone.catch(() => undefined);
  return { why, first, gone };
};

// The slot is free only once the backend is gone, so its locks are free and the pool max holds.
const release = async (
  client: pg.PoolClient,
  state: CallState,
  failed: boolean,
  note: Listener
) => {
  const free = (destroy: boolean) => {
    client.removeListener('error', note);
    client.release(destroy);
  };
  if (!state.stop) return free(failed);
  if (await state.stop.first) return free(true);
  void state.stop.gone.then(
    () => free(true),
    () => free(true)
  );
};

// After COMMIT, DISCARD ALL; on an error ROLLBACK; a client that may still run a query is killed first.
const finisher = (client: pg.PoolClient, control: Control, state: CallState) => {
  const note: Listener = (err) => void (state.seen = err);
  client.on('error', note);
  return async (failed: boolean, timer: NodeJS.Timeout): Promise<void> => {
    clearTimeout(timer);
    onOversize(client);
    const bad = state.stop
      ? undefined
      : await client.query(failed ? 'rollback' : 'discard all').then(
          () => state.seen,
          (e: unknown) => e as Error
        );
    if (bad) state.stop = stopBackend(control, state.backend, 'broken');
    await release(client, state, failed, note);
  };
};

// Spec 3.5 as one deadline for the whole call: SQL text can lift statement_timeout, not this kill.
export const openCall = (client: pg.PoolClient, control: Control, ms: number) => {
  const pid = (client as unknown as { processID: number }).processID;
  const state: CallState = { backend: { pid, login: client.user ?? '' } };
  const finish = finisher(client, control, state);
  const destroy = () => client.connection.stream.destroy();
  const stop = (why: Stop['why']) => {
    state.stop ??= stopBackend(control, state.backend, why);
    void state.stop.first.finally(destroy);
  };
  const timer = setTimeout(() => stop('time'), ms);
  onOversize(client, () => stop('large'));
  return {
    backend: state.backend,
    query: guarded(client, () => control.cancel(state.backend)),
    stopped: () => state.stop?.why,
    finish: (failed: boolean) => finish(failed, timer),
  };
};
