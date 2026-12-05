import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';

const live = livePg(4);
let fx: PgFixture;
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );
const as = (op: 'all' | 'get' | 'run', sql: string, mode: 'read' | 'write' = 'write') =>
  fx.pools.runCall(fx.target, 'usr_a', mode, { op, sql });
const rows = (sql: string) => `${sql} from generate_series(1, 200)`;

describe.runIf(live)('postgres limits (real roles)', () => {
  beforeAll(async () => {
    fx = await pgFixture();
  });
  afterAll(() => fx?.drop());

  it('run and batch stop at the byte cap, and a plain write is not affected', async () => {
    const big = rows("select repeat('x', 5000000)");
    const started = Date.now();
    expect(await code(as('run', big))).toBe('TOO_LARGE');
    const steps = [{ sql: "insert into notes (body) values ('ok')" }, { sql: big }];
    expect(await code(fx.pools.runCall(fx.target, 'usr_a', 'write', { op: 'batch', steps }))).toBe(
      'TOO_LARGE'
    );
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await as('run', "insert into notes (body) values ('w')")).toEqual({ changes: 1 });
    expect(await as('run', "update notes set body = 'v' returning body")).toEqual({ changes: 1 });
    expect(await fx.sql("select count(*)::int as n from notes where body = 'ok'")).toEqual([
      { n: 0 },
    ]);
  }, 30_000);

  it('an error message is cut to 1 KiB and carries no DETAIL or HINT', async () => {
    const err = await as('all', "select repeat('x', 3000000)::int").catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'BAD_SQL' });
    expect((err as Error).message.length).toBeLessThanOrEqual(1024);
    await as('run', "insert into notes (id, body) values (7, 'a')");
    const dup = await as('run', "insert into notes (id, body) values (7, 'b')").catch(
      (e: Error) => e
    );
    expect(dup).toMatchObject({ code: 'BAD_SQL' });
    expect((dup as Error).message).toContain('notes_pkey');
    expect((dup as Error).message).not.toMatch(/Key \(|already exists/);
  });

  it('the app login cannot write WAL or large objects with no table', async () => {
    const list = await fx.sql(
      `select p.oid::regprocedure::text as sig from pg_proc p
      where pronamespace = 'pg_catalog'::regnamespace and has_function_privilege($1, p.oid, 'execute')
      and (proname in ('pg_logical_emit_message', 'pg_create_restore_point', 'pg_switch_wal',
        'lo_create', 'lo_creat', 'lo_from_bytea', 'lo_put', 'lowrite', 'lo_truncate', 'lo_truncate64',
        'lo_import', 'lo_export') or proname like 'pg\\_replication\\_origin\\_%')`,
      [fx.app]
    );
    expect(list).toEqual([]);
    const emit = "select pg_logical_emit_message(false, 'x', 'y')";
    expect(await code(as('all', emit, 'read'))).toBe('NOT_ALLOWED');
    expect(await code(as('all', 'select lo_creat(-1)'))).toBe('NOT_ALLOWED');
  });

  it('SELECT INTO passes PREPARE, and the grants refuse it', async () => {
    expect(await code(as('run', 'select 1 as a into tq'))).toBe('NOT_ALLOWED');
    expect(await fx.sql("select to_regclass('public.tq')::text as t")).toEqual([{ t: null }]);
  });
});
