import { existsSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { type Deleting } from './deleting.js';
import { askOps, listenOps } from './ops-socket.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

// A socket path in a folder of its own; afterAll removes each folder.
const folders: string[] = [];
const socketPath = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ops-sock-'));
  folders.push(dir);
  return join(dir, 'ops.sock');
};
// One connection from a raw client: it writes `text` and gives all it read when the connection closes.
const rawAsk = (path: string, text: string) =>
  new Promise<string>((done) => {
    const socket = connect(path);
    let read = '';
    socket.setTimeout(3000, () => void socket.destroy());
    socket.on('data', (chunk: Buffer) => (read += chunk.toString('utf8')));
    socket.on('error', () => undefined);
    socket.on('close', () => done(read));
    socket.on('connect', () => socket.write(text));
  });

describe.runIf(SQLITE_TESTS)('the ops socket of a running data service', () => {
  let s: Awaited<ReturnType<typeof sqlServer>>;
  let path = '';
  let stop: () => Promise<void> = async () => undefined;
  const lines: string[] = [];
  const log = createLog(
    { extension: 'data', part: 'api', version: '0.1.0' },
    (l) => void lines.push(l)
  );
  const sql = () => sqlOn(() => s.server);
  const one = async () => sql()(await as('user-1'), 'lite', { op: 'all', sql: 'SELECT 1' });

  beforeAll(async () => {
    s = await sqlServer({ log });
    seed(s.dataDir, 'user-1');
    path = await socketPath();
    stop = await listenOps(path, s.deleting, log);
  });
  afterAll(async () => {
    await stop();
    await s.close();
    for (const dir of folders) await rm(dir, { recursive: true, force: true });
  });

  it('close and release are one line each; the service refuses the user between them', async () => {
    expect(await askOps(path, 'close user-1\n')).toEqual({ kind: 'line', text: 'closed user-1' });
    // The text names no command: delete-user and delete-migration park a user the same way.
    expect(await one()).toMatchObject({
      status: 503,
      error: {
        code: 'UNAVAILABLE',
        message:
          'the data of user user-1 is not available during an operator command; try again later',
      },
    });
    expect(await askOps(path, 'release user-1\n')).toEqual({
      kind: 'line',
      text: 'released user-1',
    });
    expect((await one()).status).toBe(200);
  });

  it('is a file of mode 0600; a bad line gets the usage', async () => {
    expect(statSync(path).mode & 0o777).toBe(0o600);
    for (const line of ['rm -rf\n', 'close\n', 'release a b\n', 'close a/b\n', 'close _global\n'])
      expect(await askOps(path, line)).toEqual({
        kind: 'line',
        text: 'error usage: close <user> | release <user>',
      });
    // The log line names the verb and the user, and nothing else.
    const asked = lines
      .filter((l) => l.includes('"msg":"data.ops"'))
      .map((l) => JSON.parse(l)['fields']);
    expect(asked).toEqual([
      { verb: 'close', user: 'user-1' },
      { verb: 'release', user: 'user-1' },
    ]);
  });

  it('answers `none` with no service on the socket, and `lost` when a service gives no line', async () => {
    expect(await askOps(join(dirname(path), 'nowhere.sock'), 'close user-1\n')).toEqual({
      kind: 'none',
    });
    // It reads and never answers.
    const silentPath = join(dirname(path), 'silent.sock');
    const silent = createServer((socket) => void socket.resume());
    await new Promise<void>((done) => silent.listen(silentPath, done));
    expect(await askOps(silentPath, 'close user-1\n', 300)).toEqual({ kind: 'lost' });
    await new Promise<void>((done) => silent.close(() => done()));
  });

  it('takes one line by connection: two lines in one write get the answer to the first', async () => {
    expect(await rawAsk(path, 'close nobody\nrelease nobody\n')).toBe('closed nobody\n');
    expect(await askOps(path, 'release nobody\n')).toEqual({
      kind: 'line',
      text: 'released nobody',
    });
  });

  it('cuts a connection whose line is over 128 characters and has no newline', async () => {
    expect(await rawAsk(path, 'a'.repeat(129))).toBe('');
  });

  it('refuses a text with no newline at the end, before it connects', async () => {
    await expect(askOps(path, 'close user-1')).rejects.toThrow('must end with a newline');
  });

  it('answers `error <reason>` when the close of the user fails', async () => {
    // The shape of a service whose handles stay: the real one refuses the user until a release.
    const reason = 'the handles of user-9 are still in use';
    const stub: Deleting = {
      is: () => false,
      guard: () => undefined,
      track: (_sub, work) => work(),
      close: async () => {
        throw new Error(reason);
      },
      release: () => undefined,
    };
    const other = await socketPath();
    const stopOne = await listenOps(other, stub, log);
    try {
      expect(await askOps(other, 'close user-9\n')).toEqual({
        kind: 'line',
        text: `error ${reason}`,
      });
    } finally {
      await stopOne();
    }
  });

  it('stops with the service: the socket file is gone', async () => {
    const other = await socketPath();
    const stopOne = await listenOps(other, s.deleting, log);
    expect(existsSync(other)).toBe(true);
    await stopOne();
    expect(existsSync(other)).toBe(false);
  });
});
