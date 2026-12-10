import pg from 'pg';
import { type DbCall, type Log, SharedError } from '@agentage/extension/internal';
import { loginCache, type PgLogins } from './pg-logins.js';
import { installGuard, verifyGuard } from './postgres/guard-install.js';
import { type MigrationFile, migratePg } from './postgres/migrate.js';
import { createPgPools, LOGIN_CHANGED, type PgMode, type PgTarget } from './postgres/pools.js';

export type PgDatabases = ReturnType<typeof createPgDatabases>;
export interface PgDatabasesDeps {
  logins: PgLogins;
  log: Log;
  // Connections of the app login for each (service, database); one call more is BUSY.
  max?: number;
  callMs?: number;
  // The owner login can change the catalog at any time: each entry is checked again after this.
  recheckMs?: number;
}

const PG_MAX = 5;
// The admin login has two connections on the estate (ADMIN_CONNECTIONS), and the admin door is rare.
const ADMIN_MAX = 2;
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

// The install at the first use, then the check again every recheckMs (lazily, at the next call); a failure is kept 5 s.
type Check = { at: number; done: Promise<void>; state: 'run' | 'ok' | 'failed' };
type Steps = { install: () => Promise<void>; verify: () => Promise<void> };
const FAILED_MS = 5_000;
const guarded = (recheckMs: number, now = Date.now) => {
  const held = new Map<string, Check>();
  const kept = (e: Check) =>
    e.state === 'run' || now() - e.at < (e.state === 'ok' ? recheckMs : FAILED_MS);
  const once = (service: string, steps: Steps) => {
    const entry = held.get(service);
    if (entry && kept(entry)) return entry.done;
    const run = entry?.state === 'ok' ? steps.verify : steps.install;
    const next: Check = { at: now(), state: 'run', done: run() };
    const settle = (state: Check['state']) => () => Object.assign(next, { at: now(), state });
    next.done.then(settle('ok'), settle('failed'));
    held.set(service, next);
    return next.done;
  };
  const failing = () => [...held.values()].some((e) => e.state === 'failed');
  return { once, failing, reset: (service: string) => void held.delete(service) };
};

const isLoginChange = (err: unknown) => err instanceof SharedError && err.message === LOGIN_CHANGED;

// The postgres databases of the services: as the app login of each, bound to the caller's sub; the admin
// login for the admin door.
export const createPgDatabases = (deps: PgDatabasesDeps) => {
  const [max, readKey] = [deps.max ?? PG_MAX, keyReader(deps.log)];
  const changed = (service: string) => {
    pools.forget(service);
    adminPools.forget(service);
    guard.reset(service);
  };
  const logins = loginCache({ logins: deps.logins, log: deps.log, changed });
  const controlUrl = (t: PgTarget) => logins.of(t.service).controlUrl;
  const key = (t: PgTarget) => readKey(controlUrl(t));
  const pools = createPgPools({
    appUrl: (t) => logins.of(t.service).appUrl,
    controlUrl,
    key,
    ...{ log: deps.log, max, callMs: deps.callMs },
  });
  // The admin login {host}__{svc}__x: it passes both policies, so its calls are the admin door only.
  const adminPools = createPgPools({
    appUrl: (t) => {
      const url = logins.of(t.service).adminUrl;
      if (!url) throw unavailable('the admin login of this service');
      return url;
    },
    controlUrl,
    key,
    ...{ log: deps.log, max: ADMIN_MAX, callMs: deps.callMs },
  });
  const [limited, adminLimited, guard] = [
    gate(max),
    gate(ADMIN_MAX),
    guarded(deps.recheckMs ?? 60_000),
  ];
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
    const { controlUrl: url, roles } = login;
    await guard.once(service, {
      install: () => installGuard(url, roles, deps.log),
      verify: () => verifyGuard(url, roles, deps.log),
    });
  };
  const call = (t: PgTarget, sub: string, mode: PgMode, dbCall: DbCall) =>
    ready(t.service)
      .then(() => limited(t, () => pools.runCall(t, sub, mode, dbCall)))
      .catch(relogin(t.service));
  // The admin door: as the admin login, with the caller of the named user. Two admin calls at a time, apart
  // from the gate of the user calls.
  const adminCall = (t: PgTarget, sub: string, dbCall: DbCall) =>
    ready(t.service)
      .then(() => adminLimited(t, () => adminPools.runCall(t, sub, 'write', dbCall)))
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
  const degraded = () => pools.degraded() || adminPools.degraded() || guard.failing();
  const end = async () => {
    await Promise.all([pools.end(), adminPools.end()]);
  };
  return { call, adminCall, migrate, degraded, end };
};
