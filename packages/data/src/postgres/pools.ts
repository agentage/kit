import pg from 'pg';
import { type DbCall, type Log, SharedError } from '@agentage/extension/internal';
import { bind, openCall, type PgMode, stillBound } from './call.js';
import { type PgQuery, tooLarge } from './capped-query.js';
import { SUB } from './caller.js';
import { type Control, createControl } from './control.js';
import { runStatement } from './statement.js';
import { PG_TYPES } from './types.js';
import { watchWire } from './wire.js';

export type { PgQuery } from './capped-query.js';
export type { PgMode } from './call.js';
export type PgTarget = { service: string; database: string };
export type PgPools = ReturnType<typeof createPgPools>;
type InCall<T> = (q: PgQuery) => Promise<T>;

export interface PgPoolsDeps {
  // The app login {host}__{svc}__a: it owns nothing and is a member of no role.
  appUrl: (target: PgTarget) => string;
  // The 32 bytes of agentage.key of that database, as the guard login reads them.
  key: (target: PgTarget) => Promise<Uint8Array>;
  // The guard login (with pg_signal_backend), that kills a call past its deadline.
  controlUrl: (target: PgTarget) => string;
  log: Log;
  max?: number;
  // The deadline of one whole call, in ms (spec 3.5: 10 s statement, 2 s more for the network).
  callMs?: number;
}

const CALL_MS = 12_000;

// The message can echo a whole value (a cast of a 30 MB text): the reply cap is not reached by it.
const MESSAGE_MAX = 1024;
// A rejected password: the caller reads its logins again (a rotation needs no restart).
export const LOGIN_CHANGED = 'the data login was changed';
const OUTAGE = /^(08|57P0[1-3]$|53300$|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)/;
const BY_STATE: Record<string, SharedError['code']> = { 25006: 'READ_ONLY', 42501: 'NOT_ALLOWED' };

// A refusal keeps its code; an outage is UNAVAILABLE; the message is postgres's own (no DETAIL or HINT), cut to 1 KiB, never the params.
export const pgError = (err: unknown): SharedError => {
  if (err instanceof SharedError) return err;
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  const text = (typeof message === 'string' ? message : String(err)).slice(0, MESSAGE_MAX);
  if (code === '28P01') return new SharedError('UNAVAILABLE', LOGIN_CHANGED);
  if (typeof code === 'string' && OUTAGE.test(code))
    return new SharedError('UNAVAILABLE', 'The store is unavailable');
  if (code === '57014' || /timeout|Connection terminated/i.test(text))
    return new SharedError('TIMEOUT', text);
  return new SharedError((typeof code === 'string' && BY_STATE[code]) || 'BAD_SQL', text);
};

// The app login can lift these (set_config): openCall's kill is the limit, these only a backstop.
const LIMITS = '-c transaction_timeout=15s -c idle_in_transaction_session_timeout=15s';
// The text of a date or time value does not hang on the server's settings.
const TEXT_FORMS = '-c TimeZone=UTC -c DateStyle=ISO,YMD -c IntervalStyle=iso_8601';

// Spec 3.5: statement 10 s, connect 5 s; no query_timeout, as it makes node-pg keep every row.
const newPool = (url: string, max: number, log: Log): pg.Pool => {
  const timeouts = { connectionTimeoutMillis: 5_000, statement_timeout: 10_000 };
  const options = `${LIMITS} ${TEXT_FORMS}`;
  const base = { connectionString: url, max, idleTimeoutMillis: 30_000, types: PG_TYPES, options };
  const pool = new pg.Pool({ ...base, ...timeouts });
  pool.on('error', (err) => log.error(err, { store: 'data-postgres' }));
  pool.on('connect', (client) => watchWire(client));
  return pool;
};

// A transaction this much past the call deadline is an orphan for the control sweep.
const STALE_MARGIN = 2_000;
const controlOf = (deps: PgPoolsDeps, target: PgTarget, appUrl: string) =>
  createControl({
    url: deps.controlUrl(target),
    login: decodeURIComponent(new URL(appUrl).username),
    staleMs: (deps.callMs ?? CALL_MS) + STALE_MARGIN,
    log: deps.log,
  });

type Entry = { pool: pg.Pool; control: Control; key?: Promise<Uint8Array> };

// One pool for each (extension service, database), made at its first call; a failed key read is tried again.
const entries = (deps: PgPoolsDeps) => {
  const open = new Map<string, Entry>();
  const entryOf = (target: PgTarget) => {
    const id = JSON.stringify([target.service, target.database]);
    const url = deps.appUrl(target);
    const found = open.get(id) ?? {
      pool: newPool(url, deps.max ?? 5, deps.log),
      control: controlOf(deps, target, url),
    };
    open.set(id, found);
    found.key ??= deps.key(target).catch((err: unknown) => {
      found.key = undefined;
      throw pgError(err);
    });
    return { pool: found.pool, control: found.control, key: found.key };
  };
  return { open, entryOf };
};

const stopError = (why: string | undefined): SharedError | undefined => {
  if (why === 'time') return new SharedError('TIMEOUT', 'The call ran over its time');
  return why === 'large' ? tooLarge() : undefined;
};

export const createPgPools = (deps: PgPoolsDeps) => {
  const { open, entryOf } = entries(deps);
  // One transaction for each call, bound to sub; fn's queries see only the rows of sub.
  const runAs = async <T>(t: PgTarget, sub: string, mode: PgMode, fn: InCall<T>) => {
    if (!SUB.test(sub)) throw new SharedError('INVALID', 'The user id is not a safe value');
    const entry = entryOf(t);
    const [key] = await Promise.all([entry.key, entry.control.ready()]);
    const client = await entry.pool.connect().catch((err: unknown) => Promise.reject(pgError(err)));
    const call = openCall(client, entry.control, deps.callMs ?? CALL_MS);
    try {
      const bound = await bind(client, [key, sub, mode], call.backend);
      const result = await fn(call.query);
      await stillBound(client, bound, mode);
      await client.query('commit');
      await call.finish(false);
      return result;
    } catch (err) {
      await call.finish(true);
      throw stopError(call.stopped()) ?? pgError(err);
    }
  };
  const runCall = (t: PgTarget, sub: string, mode: PgMode, call: DbCall) =>
    runAs(t, sub, mode, (q) => runStatement(q, call));
  const end = async () => {
    // Controls first: a held slot waits on a kill retry, which ends with its control.
    const controls = [...open.values()].map((e) => e.control.end());
    const pools = [...open.values()].map((e) => e.pool.end());
    open.clear();
    await Promise.all([...controls, ...pools]);
  };
  // A lost control connection of any entry: its calls are UNAVAILABLE until it is back.
  const degraded = () => [...open.values()].some((e) => e.control.isDown());
  // A changed login: the service's pools end, its next call makes them on the new URLs.
  const forget = (service: string) => {
    for (const [id, e] of open)
      if ((JSON.parse(id) as string[])[0] === service) {
        open.delete(id);
        void Promise.all([e.control.end(), e.pool.end()]).catch(() => undefined);
      }
  };
  return { runAs, runCall, end, degraded, forget };
};
