import pg from 'pg';
import { type Log, SharedError } from '@agentage/extension/internal';

// started: backend_start as text, so a reused pid is never hit; unset until the call is bound.
export type Backend = { pid: number; login: string; started?: string };
export type Control = ReturnType<typeof createControl>;
export interface ControlOptions {
  url: string;
  // The app login of the entry, whose stale backends the sweep ends.
  login: string;
  // A transaction older than this is past every deadline of the entry.
  staleMs: number;
  log: Log;
}

// The login too, so the guard never hits another role's backend; backend_start, so never a reused pid.
const WHERE = `from pg_stat_activity where pid = $1 and usename = $2
  and ($3::text is null or backend_start = $3::timestamptz)`;
const KILL = `select pg_cancel_backend(pid), pg_terminate_backend(pid, 5000) as gone ${WHERE}`;
// Orphans of a lost control or an earlier process; xact_start needs pg_read_all_stats.
const SWEEP = `select count(pg_terminate_backend(pid, 5000)) from pg_stat_activity where usename = $1
  and datname = current_database() and xact_start < now() - make_interval(secs => $2)`;
const MAX_WAIT = 2_000;
const args = (b: Backend) => [b.pid, b.login, b.started ?? null];

const unavailable = () => new SharedError('UNAVAILABLE', 'The store is unavailable');
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const guardPool = (url: string) =>
  new pg.Pool({
    connectionString: url,
    max: 1,
    idleTimeoutMillis: 0,
    connectionTimeoutMillis: 5_000,
    query_timeout: 10_000,
    application_name: 'agentage-data-control',
  });

type State = { ended: boolean; recovering?: Promise<void> };

const retrying = (state: State, sweep: () => Promise<boolean>) => async () => {
  for (let wait = 100; !state.ended; wait = Math.min(wait * 2, MAX_WAIT)) {
    if (await sweep()) return;
    await pause(wait);
  }
  throw unavailable();
};

// One held connection of the guard login: the app login cannot signal it, and it waits even with every slot full.
const link = (o: ControlOptions) => {
  const [pool, state] = [guardPool(o.url), { ended: false } as State];
  const sweep = () => pool.query(SWEEP, [o.login, o.staleMs / 1000]).then(() => true, failed);
  const retry = retrying(state, sweep);
  // A lost control: new calls are refused until it is back, and the sweep has run.
  function failed(err: unknown): false {
    o.log.error(err as Error, { store: 'data-postgres-control' });
    state.recovering ??= retry().finally(() => (state.recovering = undefined));
    state.recovering.catch(() => undefined);
    return false;
  }
  pool.on('error', failed);
  return { pool, state, first: sweep(), failed };
};

// True only once the backend is gone; false when the control is lost or the backend outlived the wait.
const killer =
  (pool: pg.Pool, down: () => boolean, failed: (err: unknown) => false) =>
  async (b: Backend): Promise<boolean> => {
    if (down()) return false;
    const done = await pool.query<{ gone: boolean }>(KILL, args(b)).catch(failed);
    return done !== false && done.rows.every((r) => r.gone);
  };

export const createControl = (o: ControlOptions) => {
  const { pool, state, first, failed } = link(o);
  const down = () => state.ended || state.recovering !== undefined;
  const cancel = `select pg_cancel_backend(pid) ${WHERE}`;
  return {
    ready: async () => {
      await first;
      if (down()) throw unavailable();
    },
    recovered: () => (state.ended ? Promise.reject(unavailable()) : (state.recovering ?? first)),
    isDown: down,
    cancel: (b: Backend) => void pool.query(cancel, args(b)).catch(failed),
    kill: killer(pool, down, failed),
    end: () => {
      state.ended = true;
      return pool.end();
    },
  };
};
