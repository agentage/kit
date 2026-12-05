import pg from 'pg';
import { type DbCall, type Log, SharedError } from '@agentage/extension/internal';
import { loginCache, type PgLogins } from './pg-logins.js';
import { installGuard } from './postgres/guard-install.js';
import { type MigrationFile, migratePg } from './postgres/migrate.js';
import { createPgPools, LOGIN_CHANGED, type PgMode, type PgTarget } from './postgres/pools.js';

export type PgDatabases = ReturnType<typeof createPgDatabases>;
export interface PgDatabasesDeps {
  logins: PgLogins;
  log: Log;
  // Connections of the app login for each (service, database); one call more is BUSY.
  max?: number;
  callMs?: number;
}

const PG_MAX = 5;
const unavailable = (what: string) => new SharedError('UNAVAILABLE', `${what} cannot be read`);

// agentage.key as the guard reads it; any failure is an outage, never the caller's error.
const keyReader = (log: Log) => async (url: string) => {
  const options = { connectionTimeoutMillis: 5_000, query_timeout: 5_000 };
  const client = new pg.Client({ connectionString: url, ...options });
  try {
    await client.connect();
    const { rows } = await client.query<{ k: Buffer }>('select k from agentage.key');
    if (rows[0]?.k.byteLength === 32) return new Uint8Array(rows[0].k);
  } catch (err) {
    log.error(err as Error, { store: 'data-postgres-key' });
  } finally {
    await client.end().catch(() => undefined);
  }
  throw unavailable('the database key');
};

// At most max calls of one database at a time: the next one is BUSY at once, as the in-flight cap.
const gate = (max: number) => {
  const running = new Map<string, number>();
  return async <T>(t: PgTarget, work: () => Promise<T>): Promise<T> => {
    const id = JSON.stringify([t.service, t.database]);
    const now = running.get(id) ?? 0;
    if (now >= max) throw new SharedError('BUSY', `${max} postgres calls in flight`);
    running.set(id, now + 1);
    return work().finally(() => running.set(id, (running.get(id) ?? 1) - 1));
  };
};

// The guard install of each service once, and again after each migrate; a failure is kept 5 s.
type Install = { at: number; done: Promise<void>; failed?: boolean };
const guarded = (now = Date.now) => {
  const held = new Map<string, Install>();
  const once = (service: string, run: () => Promise<void>) => {
    const entry = held.get(service);
    if (entry && (!entry.failed || now() - entry.at < 5_000)) return entry.done;
    const next: Install = { at: now(), done: run() };
    next.done.catch(() => Object.assign(next, { at: now(), failed: true }));
    held.set(service, next);
    return next.done;
  };
  const failing = () => [...held.values()].some((e) => e.failed);
  return { once, failing, reset: (service: string) => void held.delete(service) };
};

const isLoginChange = (err: unknown) => err instanceof SharedError && err.message === LOGIN_CHANGED;

// The postgres databases of the services, as the app login of each, bound to the caller's sub.
export const createPgDatabases = (deps: PgDatabasesDeps) => {
  const [max, readKey] = [deps.max ?? PG_MAX, keyReader(deps.log)];
  const changed = (service: string) => pools.forget(service);
  const logins = loginCache({ logins: deps.logins, log: deps.log, changed });
  const pools = createPgPools({
    appUrl: (t) => logins.of(t.service).appUrl,
    controlUrl: (t) => logins.of(t.service).controlUrl,
    key: (t) => readKey(logins.of(t.service).controlUrl),
    ...{ log: deps.log, max, callMs: deps.callMs },
  });
  const [limited, guard] = [gate(max), guarded()];
  // A rejected password: the next call reads the secret files again and makes new pools.
  const relogin = (service: string) => (err: unknown) => {
    if (isLoginChange(err)) {
      logins.forget(service);
      pools.forget(service);
    }
    throw err;
  };
  const ready = async (service: string) => {
    const login = await logins.load(service);
    await guard.once(service, () => installGuard(login.controlUrl, login.roles, deps.log));
  };
  const call = (t: PgTarget, sub: string, mode: PgMode, dbCall: DbCall) =>
    ready(t.service)
      .then(() => limited(t, () => pools.runCall(t, sub, mode, dbCall)))
      .catch(relogin(t.service));
  // The guard install runs again first; after the run, the next call checks the rule again.
  const migrate = async (t: PgTarget, files: MigrationFile[]) => {
    const login = await logins.load(t.service);
    try {
      await installGuard(login.controlUrl, login.roles, deps.log, false);
      return await migratePg(login, files);
    } catch (err) {
      return relogin(t.service)(err);
    } finally {
      guard.reset(t.service);
    }
  };
  // A failed guard install (a wrong guard login, no lockdown) is an outage of postgres too.
  const degraded = () => pools.degraded() || guard.failing();
  return { call, migrate, degraded, end: pools.end };
};
