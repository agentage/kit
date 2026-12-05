import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { type DbOutcome } from '@agentage/extension/internal';
import { GONE, openStatus, OVER, type Status, watched } from './memory-watch.js';
import { SQLITE_TESTS } from './test-support/sql-server.js';

const OK: DbOutcome = { ok: true, value: 1 };
const later = (out: DbOutcome, ms: number) => new Promise<DbOutcome>((r) => setTimeout(r, ms, out));
const never = new Promise<DbOutcome>(() => undefined);
const MB = 2 ** 20;
const reads = (...sizes: ReturnType<Status['rss']>[]): Status => ({
  rss: () => (sizes.length > 1 ? sizes.shift() : sizes[0]),
  close: () => undefined,
});

describe('watched', () => {
  it('lets a call under the limit finish and kills nothing', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5 };
    expect(await watched(reads(50 * MB), later(OK, 30), kill, watch)).toEqual(OK);
    expect(kill).not.toHaveBeenCalled();
  });

  it('kills the worker and answers TOO_LARGE when a sample passes the limit mid call', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5 };
    expect(await watched(reads(101 * MB), never, kill, watch)).toEqual(OVER);
    expect(kill).toHaveBeenCalled();
  });

  it('drops the worker when only the sample after the call is over the limit', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 1000 };
    expect(await watched(reads(500 * MB), Promise.resolve(OK), kill, watch)).toEqual(OK);
    expect(kill).toHaveBeenCalledTimes(1);
  });

  it('an unread sample (its own trouble) kills nothing; the call goes on', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5 };
    expect(await watched(reads(undefined), later(OK, 50), kill, watch)).toEqual(OK);
    expect(kill).not.toHaveBeenCalled();
  });

  it('a worker that is gone is dropped and the call fails UNAVAILABLE', async () => {
    const kill = vi.fn();
    const watch = { limit: 100 * MB, everyMs: 5 };
    expect(await watched(reads('gone'), never, kill, watch)).toEqual(GONE);
    const none = await watched(undefined, Promise.resolve(OK), kill, watch);
    expect([none, kill.mock.calls.length]).toEqual([GONE, 2]);
    expect(GONE).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe.runIf(existsSync('/proc/self/status'))('openStatus', () => {
  it('reads a process from the one descriptor until it has ended, then says gone', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1e6)']);
    const status = openStatus(child.pid ?? 0);
    expect(status.rss()).toBeGreaterThan(0);
    child.kill('SIGKILL');
    await once(child, 'exit');
    expect(status.rss()).toBe('gone');
    status.close();
    expect(status.rss()).toBe('gone');
    expect(() => openStatus(2 ** 22 + 1)).toThrow();
  });
});

// A long call on a capped worker while the service has no descriptor left (the review's 1500 sockets).
const FULL_TABLE = `
const dist = process.argv[1];
const { createSqlitePool } = await import(dist + 'sqlite-pool.js');
const { executorOf } = await import(dist + 'memory-cap.js');
const { mkdtempSync, openSync, closeSync, rmSync } = await import('node:fs');
const dir = mkdtempSync(process.argv[2] + '/emfile-');
const executor = executorOf({ sqlite: { heapMb: 64, capMb: 208, noCap: false } });
const pool = createSqlitePool({ executor });
const input = { dataDir: dir, ownerId: 'victim', name: 'lite', mode: 'write', file: dir + '/v.sqlite' };
await pool.call(input, { op: 'get', sql: 'SELECT 1 AS a' });
const sql = 'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r WHERE n<3000000) SELECT count(*) AS c FROM r';
const long = pool.call(input, { op: 'get', sql });
const fds = [];
let full = false;
try { for (;;) fds.push(openSync('/dev/null')); } catch (err) { full = err.code === 'EMFILE'; }
const out = await long;
fds.forEach((fd) => closeSync(fd));
await pool.close();
rmSync(dir, { recursive: true });
console.log(JSON.stringify({ full, out }));
`;

describe.runIf(SQLITE_TESTS && existsSync('/proc/self/status'))('a full descriptor table', () => {
  it('does not stop a call of a worker watched from before', async () => {
    const dist = new URL('../dist/', import.meta.url).pathname;
    const node = [process.execPath, '--input-type=module', '-e', FULL_TABLE, dist, tmpdir()];
    const args = ['-c', 'ulimit -n 256 && exec "$@"', 'sh', ...node];
    const { stdout } = await promisify(execFile)('/bin/sh', args);
    const { full, out } = JSON.parse(stdout) as { full: boolean; out: DbOutcome };
    expect([full, out]).toEqual([true, { ok: true, value: { c: 3_000_000 } }]);
  }, 20_000);
});
