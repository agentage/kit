import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataLog } from './app.js';
import { runOps } from './ops-commands.js';
import { listenOps } from './ops-socket.js';
import { PG_DATA_FILE, pgServer } from './test-support/pg-server.js';
import { livePg } from './test-support/postgres.js';
import { as, sqlOn } from './test-support/sql-server.js';
import { until } from './test-support/until.js';

const live = livePg(1);
let up: Awaited<ReturnType<typeof pgServer>>;
const sql = sqlOn(() => up.server);
// The insert commits when the sleep ends: the call is in flight until then.
const SLOW = {
  op: 'run',
  sql: "insert into notes (body) select 'late' from pg_sleep(2)",
};
const rowsOf = async (sub: string) =>
  (await up.fx.sql('select body from notes where owner = $1', [sub])).length;

beforeAll(async () => {
  if (live) up = await pgServer({ admin: 'x' });
});
afterAll(() => up?.close());

describe.runIf(live)('delete-user with a postgres call in flight', () => {
  it('waits for the call: no row of the user is left, and its token is refused after', async () => {
    const token = await as('user-a');
    const put = { op: 'run', sql: 'insert into notes (body) values ($1)', params: ['first'] };
    expect((await sql(token, 'pg', put)).status).toBe(200);
    const path = join(await mkdtemp(join(tmpdir(), 'ops-flight-')), 'ops.sock');
    // The command reads the data file of the container: the notes service only (its secrets are mounted).
    const file = join(dirname(path), 'data.json');
    await writeFile(
      file,
      JSON.stringify({ ...PG_DATA_FILE, services: { notes: PG_DATA_FILE.services.notes } })
    );
    const stop = await listenOps(path, up.deleting, dataLog('0.1.0'));
    try {
      const call = sql(token, 'pg', SLOW);
      await until(
        async () =>
          (await up.fx.sql("select 1 from pg_stat_activity where query like '%pg_sleep%'")).length >
          1
      );
      const [stdout, stderr] = [new PassThrough(), new PassThrough()];
      const env = {
        ...up.env,
        AGENTAGE_DATA_FILE: file,
        AGENTAGE_DATA_SECRETS_DIR: up.secrets,
        AGENTAGE_DATA_OPS_SOCKET: path,
      };
      const code = await runOps(['delete-user', 'user-a', '--yes'], { env, stdout, stderr });
      expect([code, (await call).status, await rowsOf('user-a')]).toEqual([0, 200, 0]);
      // The mark stays after a success: a token minted before the delete cannot write a new row.
      expect(await sql(token, 'pg', put)).toMatchObject({ status: 503 });
      expect(await rowsOf('user-a')).toBe(0);
    } finally {
      await stop();
      await rm(dirname(path), { recursive: true, force: true });
      up.deleting.release('user-a');
    }
  });
});
