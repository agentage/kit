import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { dataLog } from './app.js';
import { runOps } from './ops-commands.js';
import { createDeleting } from './deleting.js';
import { listenOps } from './ops-socket.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

const ALL = { op: 'all', sql: 'SELECT body FROM t' };
const PUT = { op: 'run', sql: 'INSERT INTO t (body) VALUES (?)', params: ['mine'] };
const socketPath = async () => join(await mkdtemp(join(tmpdir(), 'ops-sock-')), 'ops.sock');
// The operator command with its streams read to the end.
const ops = async (args: string[], env: Record<string, string>) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const [out, err]: [Buffer[], Buffer[]] = [[], []];
  stdout.on('data', (c: Buffer) => void out.push(c));
  stderr.on('data', (c: Buffer) => void err.push(c));
  const code = await runOps(args, { env, stdout, stderr });
  return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() };
};

// A service on a socket of its own: `answer` answers each line it got, and it keeps the lines.
const fakeService = async (answer: (line: string, socket: Socket) => void) => {
  const root = mkdtempSync(join(tmpdir(), 'ops-fake-'));
  const path = join(root, 'ops.sock');
  const asked: string[] = [];
  const service = createServer((socket) => {
    socket.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();
      asked.push(line);
      answer(line, socket);
    });
  });
  await new Promise<void>((done) => service.listen(path, done));
  return {
    root,
    path,
    asked,
    close: async () => {
      await new Promise<void>((done) => service.close(() => done()));
      await rm(root, { recursive: true, force: true });
    },
  };
};
// A data folder with the user alice in it, under a fake service.
const aliceOf = (s: { root: string; path: string }) => {
  const data = join(s.root, 'data');
  mkdirSync(join(data, 'alice', 'notes'), { recursive: true });
  return { data, env: { AGENTAGE_DATA_DIR: data, AGENTAGE_DATA_OPS_SOCKET: s.path } };
};

describe.runIf(SQLITE_TESTS)('delete-user while the service runs', () => {
  it('the service closes the handles, the command removes the folder, and the user stays parked', async () => {
    const s = await sqlServer();
    const path = await socketPath();
    const stop = await listenOps(path, s.deleting, dataLog('0.1.0'));
    try {
      seed(s.dataDir, 'user-1');
      await sqlOn(() => s.server)(await as('user-1'), 'lite', PUT);
      const port = new URL(s.server.url).port;
      const got = await ops(['delete-user', 'user-1', '--yes', '--files-only'], {
        AGENTAGE_DATA_DIR: s.dataDir,
        PORT: port,
        AGENTAGE_DATA_OPS_SOCKET: path,
      });
      expect([got.code, got.err]).toEqual([
        0,
        expect.stringMatching(/^removed user-1 \d+ bytes in all$/m),
      ]);
      expect(existsSync(join(s.dataDir, 'user-1'))).toBe(false);
      // A success keeps the mark: a token that was minted before the delete is refused for 10 minutes.
      expect(s.deleting.is('user-1')).toBe(true);
      const refused = await sqlOn(() => s.server)(await as('user-1'), 'lite', ALL);
      expect(refused).toMatchObject({ status: 503, error: { code: 'UNAVAILABLE' } });
      s.deleting.release('user-1');
      // The user id is free again: its next call opens a new database, with no table of the old one.
      const fresh = await sqlOn(() => s.server)(await as('user-1'), 'lite', {
        op: 'get',
        sql: 'SELECT 1 AS one',
      });
      expect([fresh.status, fresh.data]).toEqual([200, { one: 1 }]);
      expect(existsSync(join(s.dataDir, 'user-1'))).toBe(true);
    } finally {
      await stop();
      await s.close();
      await rm(dirname(path), { recursive: true, force: true });
    }
  });
});

describe('delete-user and a call that does not end', () => {
  it('fails closed after the wait: nothing is removed, and the user is released', async () => {
    const users = createDeleting({ invalidate: async () => undefined, held: () => 0 }, '/x', {
      waitMs: 300,
    });
    const path = await socketPath();
    const stop = await listenOps(path, users, dataLog('0.1.0'));
    const data = join(dirname(path), 'data');
    mkdirSync(join(data, 'alice', 'notes'), { recursive: true });
    void users.track('alice', () => new Promise<void>(() => undefined));
    try {
      const env = { AGENTAGE_DATA_DIR: data, AGENTAGE_DATA_OPS_SOCKET: path };
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], env);
      expect([got.code, got.err.includes('calls of user alice are still running')]).toEqual([
        1,
        true,
      ]);
      expect([existsSync(join(data, 'alice')), users.is('alice')]).toEqual([true, false]);
    } finally {
      await stop();
      await rm(dirname(path), { recursive: true, force: true });
    }
  });
});

describe('delete-user and a service on the socket', () => {
  it('removes nothing and asks for a release when the service could not close the handles', async () => {
    // A service that cannot close the handles today: its answer to close is an error.
    const s = await fakeService((line, socket) =>
      socket.end(
        line.startsWith('close')
          ? 'error the handles of user alice are still in use\n'
          : `released ${line.slice(8)}\n`
      )
    );
    try {
      const { data, env } = aliceOf(s);
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], env);
      expect([
        got.code,
        got.err.includes('did not close the handles of alice (the handles'),
      ]).toEqual([1, true]);
      expect(s.asked).toEqual(['close alice', 'release alice']);
      expect(existsSync(join(data, 'alice'))).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('removes nothing and asks for a release when the service gives no line', async () => {
    // It ends the connection with no answer: it may hold the user, so the release undoes a late close.
    const s = await fakeService((_line, socket) => socket.end());
    try {
      const { data, env } = aliceOf(s);
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], env);
      expect([got.code, got.err.includes('gave no answer on the ops socket')]).toEqual([1, true]);
      expect(s.asked).toEqual(['close alice', 'release alice']);
      expect(existsSync(join(data, 'alice'))).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('asks for the close once, after the walk of the folder and right before the removal', async () => {
    let data = '';
    const s = await fakeService((line, socket) => {
      // A write of the user that ends while the close is on its way.
      if (line.startsWith('close')) writeFileSync(join(data, 'alice', 'notes', 'late'), 'x');
      socket.end(
        line.startsWith('close') ? `closed ${line.slice(6)}\n` : `released ${line.slice(8)}\n`
      );
    });
    try {
      const made = aliceOf(s);
      data = made.data;
      writeFileSync(join(data, 'alice', 'notes', 'a'), 'abc');
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], made.env);
      expect([got.code, s.asked, existsSync(join(data, 'alice'))]).toEqual([
        0,
        ['close alice'],
        false,
      ]);
      // The numbers are those of the walk, which came before the close: the late file is not in them.
      expect(got.err).toMatch(/^removed alice 3 bytes in all$/m);
    } finally {
      await s.close();
    }
  });

  it('walks once more after the close: a folder that a call in flight made is removed', async () => {
    let data = '';
    const s = await fakeService((line, socket) => {
      // A call of the user that passed the guard makes the folder while the close is on its way.
      if (line.startsWith('close')) {
        mkdirSync(join(data, 'alice', 'notes', 'sqlite', 'lite'), { recursive: true });
        writeFileSync(join(data, 'alice', 'notes', 'sqlite', 'lite', 'db.sqlite'), 'abc');
      }
      socket.end(
        line.startsWith('close') ? `closed ${line.slice(6)}\n` : `released ${line.slice(8)}\n`
      );
    });
    try {
      const made = aliceOf(s);
      data = made.data;
      rmSync(join(data, 'alice'), { recursive: true, force: true });
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], made.env);
      expect([got.code, s.asked, existsSync(join(data, 'alice'))]).toEqual([
        0,
        ['close alice'],
        false,
      ]);
      // The numbers are those of the walk that came after the close: the folder made in between is in them.
      expect(got.err).toMatch(
        /^removed alice\/notes\/sqlite\/lite 3 bytes\nremoved alice 3 bytes in all$/m
      );
    } finally {
      await s.close();
    }
  });

  it('a folder gone after the walk counts 0: the removal prints nothing of it', async () => {
    let data = '';
    const s = await fakeService((line, socket) => {
      // A call of the user that removes its own data while the close is on its way.
      if (line.startsWith('close')) rmSync(join(data, 'alice'), { recursive: true, force: true });
      socket.end(
        line.startsWith('close') ? `closed ${line.slice(6)}\n` : `released ${line.slice(8)}\n`
      );
    });
    try {
      const made = aliceOf(s);
      data = made.data;
      writeFileSync(join(data, 'alice', 'notes', 'a'), 'abc');
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], made.env);
      expect([got.code, s.asked, existsSync(join(data, 'alice'))]).toEqual([
        0,
        ['close alice'],
        false,
      ]);
      expect(got.err).not.toContain('removed alice');
    } finally {
      await s.close();
    }
  });

  it('a second walk that fails releases the user, and nothing is removed', async () => {
    let data = '';
    const s = await fakeService((line, socket) => {
      // A call of the user that passed the guard puts a link in place of the folder while the close is on
      // its way: the second walk refuses, and the release must go out all the same.
      if (line.startsWith('close')) {
        rmSync(join(data, 'alice'), { recursive: true, force: true });
        symlinkSync(join(data, 'elsewhere'), join(data, 'alice'));
      }
      socket.end(
        line.startsWith('close') ? `closed ${line.slice(6)}\n` : `released ${line.slice(8)}\n`
      );
    });
    try {
      const made = aliceOf(s);
      data = made.data;
      // No folder at the walk: the second walk after the close is the one that meets the link.
      rmSync(join(data, 'alice'), { recursive: true, force: true });
      mkdirSync(join(data, 'elsewhere'));
      const got = await ops(['delete-user', 'alice', '--yes', '--files-only'], made.env);
      expect([got.code, got.err.includes('is a symbolic link')]).toEqual([1, true]);
      expect(s.asked).toEqual(['close alice', 'release alice']);
      expect(existsSync(join(data, 'elsewhere'))).toBe(true);
    } finally {
      await s.close();
    }
  });
});
