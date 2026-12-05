import pg from 'pg';
import { type DbCall, type Log, SharedError } from '@agentage/extension/internal';
import { BIND_SQL, CALLER_SETTING, signCaller, SUB } from './caller.js';
import { runStatement } from './statement.js';

type PgRow = Record<string, unknown>;
export type PgQuery = (text: string, params?: unknown[]) => Promise<pg.QueryResult<PgRow>>;
export type PgMode = 'read' | 'write';
export type PgTarget = { service: string; database: string };
export type PgPools = ReturnType<typeof createPgPools>;
type InCall<T> = (q: PgQuery) => Promise<T>;

export interface PgPoolsDeps {
  // The app login {host}__{svc}__a: it owns nothing and is a member of no role.
  appUrl: (target: PgTarget) => string;
  // The 32 bytes of agentage.key of that database, as the guard login reads them.
  key: (target: PgTarget) => Promise<Uint8Array>;
  log: Log;
  max?: number;
}

const OUTAGE = /^(08|57P0[1-3]$|53300$|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)/;
const BY_STATE: Record<string, SharedError['code']> = { 25006: 'READ_ONLY', 42501: 'NOT_ALLOWED' };

// A refusal keeps its code; an outage is UNAVAILABLE; the message is postgres's own, never the params.
export const pgError = (err: unknown): SharedError => {
  if (err instanceof SharedError) return err;
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : String(err);
  if (typeof code === 'string' && OUTAGE.test(code))
    return new SharedError('UNAVAILABLE', 'The store is unavailable');
  if (code === '57014' || /timeout|Connection terminated/i.test(text))
    return new SharedError('TIMEOUT', text);
  return new SharedError((typeof code === 'string' && BY_STATE[code]) || 'BAD_SQL', text);
};

// The extended protocol even with no params: one statement per message, so no second one rides along.
const extended =
  (client: pg.PoolClient): PgQuery =>
  (text, params) => {
    const config = { text, values: params ?? [], queryMode: 'extended' };
    return client.query<PgRow>(config);
  };

// Spec 8.2 step 1 in one message (BEGIN, then the bind); step 2 the signed value as a parameter.
const bind = async (client: pg.PoolClient, key: Uint8Array, sub: string, mode: PgMode) => {
  const open = mode === 'read' ? 'begin read only' : 'begin';
  const results = (await client.query(`${open}; select ${BIND_SQL} as bind`)) as unknown;
  const found = (results as pg.QueryResult<{ bind: string }>[])[1]?.rows[0]?.bind ?? '';
  const value = signCaller(key, sub, found);
  await extended(client)(`select set_config('${CALLER_SETTING}', $1, true)`, [value]);
};

// After COMMIT, DISCARD ALL: no session setting or lock reaches the next call; an error destroys the client.
const finisher = (client: pg.PoolClient) => {
  let seen: Error | undefined;
  const note = (err: Error) => void (seen = err);
  client.on('error', note);
  return async (failed: boolean): Promise<void> => {
    const bad = await client.query(failed ? 'rollback' : 'discard all').then(
      () => seen,
      (e: unknown) => e as Error
    );
    client.removeListener('error', note);
    client.release(failed || bad);
  };
};

// Spec 3.5: statement 10 s, connect 5 s; the client waits 2 s more if the network hangs.
const newPool = (url: string, max: number, log: Log): pg.Pool => {
  const timeouts = {
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    query_timeout: 12_000,
  };
  const pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000, ...timeouts });
  pool.on('error', (err) => log.error(err, { store: 'data-postgres' }));
  return pool;
};

type Entry = { pool: pg.Pool; key?: Promise<Uint8Array> };

// One pool for each (extension service, database), made at its first call; a failed key read is tried again.
const entries = (deps: PgPoolsDeps) => {
  const open = new Map<string, Entry>();
  const entryOf = (target: PgTarget) => {
    const id = JSON.stringify([target.service, target.database]);
    const found = open.get(id) ?? { pool: newPool(deps.appUrl(target), deps.max ?? 5, deps.log) };
    open.set(id, found);
    found.key ??= deps.key(target).catch((err: unknown) => {
      found.key = undefined;
      throw pgError(err);
    });
    return { pool: found.pool, key: found.key };
  };
  return { open, entryOf };
};

export const createPgPools = (deps: PgPoolsDeps) => {
  const { open, entryOf } = entries(deps);
  // One transaction for each call, bound to sub; fn's queries see only the rows of sub.
  const runAs = async <T>(t: PgTarget, sub: string, mode: PgMode, fn: InCall<T>) => {
    if (!SUB.test(sub)) throw new SharedError('INVALID', 'The user id is not a safe value');
    const entry = entryOf(t);
    const key = await entry.key;
    const client = await entry.pool.connect().catch((err: unknown) => Promise.reject(pgError(err)));
    const finish = finisher(client);
    try {
      await bind(client, key, sub, mode);
      const result = await fn(extended(client));
      await client.query('commit');
      await finish(false);
      return result;
    } catch (err) {
      await finish(true);
      throw pgError(err);
    }
  };
  const runCall = (t: PgTarget, sub: string, mode: PgMode, call: DbCall) =>
    runAs(t, sub, mode, (q) => runStatement(q, call));
  const end = async () => {
    const pools = [...open.values()].map((e) => e.pool.end());
    open.clear();
    await Promise.all(pools);
  };
  return { runAs, runCall, end };
};
