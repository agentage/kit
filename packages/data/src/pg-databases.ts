import pg from 'pg';
import { type DbCall, type Log, SharedError } from '@agentage/extension/internal';
import { type PgLogin, type PgLogins } from './pg-logins.js';
import { createPgPools, type PgMode, type PgTarget } from './postgres/pools.js';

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

// The logins of each service, read once; a failed read is tried again at the next call.
const loginCache = ({ logins, log }: PgDatabasesDeps) => {
  const [found, known] = [new Map<string, Promise<PgLogin>>(), new Map<string, PgLogin>()];
  const read = (service: string) =>
    logins(service).then(
      (login) => (known.set(service, login), login),
      (err: unknown) => {
        found.delete(service);
        log.error(err as Error, { store: 'data-postgres-logins' });
        throw unavailable('the postgres logins of this service');
      }
    );
  const load = (service: string): Promise<PgLogin> => {
    const once = found.get(service) ?? read(service);
    found.set(service, once);
    return once;
  };
  const of = (t: PgTarget) => known.get(t.service) as PgLogin;
  return { load, of };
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

// The postgres databases of the services, as the app login of each, bound to the caller's sub.
export const createPgDatabases = (deps: PgDatabasesDeps) => {
  const [max, logins, readKey] = [deps.max ?? PG_MAX, loginCache(deps), keyReader(deps.log)];
  const pools = createPgPools({
    appUrl: (t) => logins.of(t).appUrl,
    controlUrl: (t) => logins.of(t).controlUrl,
    key: (t) => readKey(logins.of(t).controlUrl),
    ...{ log: deps.log, max, callMs: deps.callMs },
  });
  const limited = gate(max);
  const call = async (t: PgTarget, sub: string, mode: PgMode, dbCall: DbCall) => {
    await logins.load(t.service);
    return limited(t, () => pools.runCall(t, sub, mode, dbCall));
  };
  return { call, degraded: pools.degraded, end: pools.end };
};
