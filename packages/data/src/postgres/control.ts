import pg from 'pg';
import { type Log } from '@agentage/extension/internal';

export type Backend = { pid: number; login: string };
export type Control = ReturnType<typeof createControl>;

// The login too, so the guard never hits another role's backend; backend_start is hidden from it.
const WHERE = 'from pg_stat_activity where pid = $1 and usename = $2';

// One held connection of the guard login: the app login cannot signal it, and it waits even with every slot full.
export const createControl = (url: string, log: Log) => {
  const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 5_000 };
  const pool = new pg.Pool({ connectionString: url, max: 1, idleTimeoutMillis: 0, ...timeouts });
  const failed = (err: unknown) => log.error(err as Error, { store: 'data-postgres-control' });
  pool.on('error', failed);
  void pool.query('select 1').catch(failed);
  const signal = (what: string) => async (b: Backend) => {
    await pool.query(`select ${what} ${WHERE}`, [b.pid, b.login]).catch(failed);
  };
  return {
    cancel: signal('pg_cancel_backend(pid)'),
    kill: signal('pg_cancel_backend(pid), pg_terminate_backend(pid, 5000)'),
    end: () => pool.end(),
  };
};
