import { execFileSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type * as fsp from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runOps } from './ops-commands.js';

let vanish: ((dir: string) => void) | undefined;
let refuse = false;
let failLstat: ((path: string) => void) | undefined;
// The walk of a command runs while the service serves the user, so a name can go after its listing. The
// mock gives each listing in a fixed order, then runs what the test asks for on the folder it named.
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof fsp>();
  return {
    ...real,
    readdir: async (...args: Parameters<typeof fsp.readdir>) => {
      if (refuse)
        throw Object.assign(new Error('the listing is refused for the test'), { code: 'EACCES' });
      const got = await real.readdir(...args);
      const key = (one: (typeof got)[number]) => String(typeof one === 'string' ? one : one.name);
      vanish?.(String(args[0]));
      return [...got].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    },
    lstat: async (...args: Parameters<typeof fsp.lstat>) => {
      failLstat?.(String(args[0]));
      return real.lstat(...args);
    },
  };
});

let root = '';
let data = '';
let closedPort = '';
const git = (args: string[], cwd = root) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString();

const sqlite = (user: string, ext: string, rows: number) => {
  const dir = join(data, user, ext, 'sqlite', 'lite');
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, 'db.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (v INTEGER)');
  for (let i = 0; i < rows; i++) db.prepare('INSERT INTO t VALUES (?)').run(i);
  return db;
};

const repo = (user: string) => {
  const work = join(root, `work-${user}`);
  git(['init', '-q', '-b', 'main', work]);
  git(['commit', '-q', '--allow-empty', '-m', `note of ${user}`], work);
  git(['clone', '-q', '--bare', work, join(data, user, 'memory', 'git', 'vaults', 'repo.git')]);
};

const run = async (args: string[], env: Record<string, string> = {}) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const archive = join(root, 'out.tar');
  const file = createWriteStream(archive);
  stdout.pipe(file);
  const err: Buffer[] = [];
  const out: Buffer[] = [];
  stderr.on('data', (c: Buffer) => err.push(c));
  stdout.on('data', (c: Buffer) => out.push(c));
  const code = await runOps(args, {
    // No service of these tests is on that socket: the default path is shared by every service of one machine.
    env: {
      AGENTAGE_DATA_DIR: data,
      PORT: closedPort,
      AGENTAGE_DATA_OPS_SOCKET: join(root, 'ops.sock'),
      ...env,
    },
    stdout,
    stderr,
  });
  stdout.end();
  await new Promise((done) => file.on('close', done));
  return { code, err: Buffer.concat(err).toString(), out: Buffer.concat(out).toString(), archive };
};

const unpack = (archive: string) => {
  const dir = join(root, 'unpacked');
  mkdirSync(dir);
  execFileSync('tar', ['-x', '-f', archive, '-C', dir]);
  return dir;
};

const count = (file: string) => {
  const db = new DatabaseSync(file);
  const check = db.prepare('PRAGMA integrity_check').get();
  const n = db.prepare('SELECT count(*) AS n FROM t').get();
  db.close();
  return [check?.['integrity_check'], n?.['n']];
};

// A port that was free a moment ago: fetch itself refuses ports such as 1, which is not a refused connection.
const freePort = async () => {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  await new Promise((done) => server.close(done));
  return String(typeof address === 'object' && address ? address.port : 0);
};

beforeEach(async () => {
  vanish = undefined;
  refuse = false;
  failLstat = undefined;
  closedPort = await freePort();
  root = await mkdtemp(join(tmpdir(), 'data-ops-'));
  data = join(root, 'data');
  for (const user of ['alice', 'bob', '_global']) sqlite(user, 'notes', 3).close();
  repo('alice');
  mkdirSync(join(root, 'outside'));
  writeFileSync(join(root, 'outside', 'secret.txt'), 'secret');
  symlinkSync(join(root, 'outside'), join(data, 'alice', 'notes', 'planted'));
});

afterEach(() => rm(root, { recursive: true, force: true }));

// A stub of the data service on an ops socket of its own: one line in, one line out, as the real one,
// and it keeps the lines that it got.
const stubService = async (onClose?: (user: string) => void) => {
  const path = join(root, 'stub.sock');
  const asked: string[] = [];
  const server = createSocketServer((socket) => {
    socket.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();
      asked.push(line);
      if (line.startsWith('close')) onClose?.(line.slice(6));
      socket.end(
        line.startsWith('close') ? `closed ${line.slice(6)}\n` : `released ${line.slice(8)}\n`
      );
    });
  });
  await new Promise<void>((done) => server.listen(path, done));
  return {
    asked,
    env: { AGENTAGE_DATA_OPS_SOCKET: path },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
};

type Stub = Awaited<ReturnType<typeof stubService>>;

// Each test of the delete-migration block runs against a stub of the service, and it closes on each way out.
const withService = async (body: (s: Stub) => Promise<void>) => {
  const s = await stubService();
  try {
    await body(s);
  } finally {
    await s.close();
  }
};

// The stored files of one database of delete-migration: folders 0700, files 0600, as the migrate route makes them.
const stored = (ext: string, name: string, files: string[]) => {
  const dir = join(data, '_migrations', ext, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const f of files) writeFileSync(join(dir, f), `-- ${f}\n`, { mode: 0o600 });
};

// PRAGMA user_version of the sqlite/lite database of one holder, as the migrate route leaves it.
const versioned = (user: string, n: number) => {
  const db = new DatabaseSync(join(data, user, 'notes', 'sqlite', 'lite', 'db.sqlite'));
  db.exec(`PRAGMA user_version = ${n}`);
  db.close();
};

describe('ops export-user', () => {
  it('archives one user: SQLite mid-write opens cleanly, git as a bare repo, no other user', async () => {
    const live = new DatabaseSync(join(data, 'alice', 'notes', 'sqlite', 'lite', 'db.sqlite'));
    live.exec('BEGIN; INSERT INTO t VALUES (99)');
    const got = await run(['export-user', 'alice']);
    live.exec('COMMIT');
    live.close();
    expect(got.code).toBe(0);
    expect(got.err).toContain('postgres: the rows of this user');
    const dir = unpack(got.archive);
    expect(count(join(dir, 'alice', 'notes', 'sqlite', 'lite', 'db.sqlite'))).toEqual(['ok', 3]);
    const bare = join(dir, 'alice', 'memory', 'git', 'vaults', 'repo.git');
    expect(git(['--git-dir', bare, 'log', '--format=%s', 'main'])).toBe('note of alice\n');
    expect(existsSync(join(dir, 'bob'))).toBe(false);
    expect(existsSync(join(dir, '_global'))).toBe(false);
    expect(existsSync(join(dir, 'alice', 'notes', 'planted'))).toBe(false);
  });

  it('snapshot: every top folder in the estate member layout, git as a bundle, no dot part', async () => {
    mkdirSync(join(data, 'alice', 'memory', 'git', 'vaults', '.deleted', 'old.git'), {
      recursive: true,
    });
    const got = await run(['snapshot']);
    expect(got.code).toBe(0);
    const names = execFileSync('tar', ['-tf', got.archive]).toString().trim().split('\n');
    expect(names.filter((n) => /(^|\/)\./.test(n) || n.endsWith('.git/'))).toEqual([]);
    const dir = unpack(got.archive);
    for (const user of ['alice', 'bob', '_global'])
      expect(count(join(dir, user, 'notes', 'sqlite', 'lite', 'db.sqlite'))).toEqual(['ok', 3]);
    const bundle = join(dir, 'alice', 'memory', 'git', 'vaults.bundle');
    expect(git(['bundle', 'list-heads', bundle])).toContain('refs/heads/main');
  });

  it('snapshot: each named repo of a git database is a bundle one folder deeper; one with no ref has none', async () => {
    // The named repos of the database vaults of alice: one with a ref, one with none, and one with a name
    // that the service refuses.
    const home = join(data, 'alice', 'memory', 'git', 'vaults');
    for (const name of ['work', 'odd.name'])
      git(['clone', '-q', '--bare', join(root, 'work-alice'), join(home, name, 'repo.git')]);
    git(['init', '-q', '--bare', join(home, 'empty', 'repo.git')]);
    const got = await run(['snapshot']);
    expect(got.code).toBe(0);
    const names = execFileSync('tar', ['-tf', got.archive]).toString().trim().split('\n');
    expect(names).toContain('alice/memory/git/vaults/work.bundle');
    expect(names).toContain('alice/memory/git/vaults.bundle');
    for (const name of ['empty', 'odd.name'])
      expect(names).not.toContain(`alice/memory/git/vaults/${name}.bundle`);
    expect(names.filter((n) => /(^|\/)\./.test(n) || n.endsWith('.git/'))).toEqual([]);
    // A restore reads the member back with one mirror clone.
    const bundle = join(unpack(got.archive), 'alice', 'memory', 'git', 'vaults', 'work.bundle');
    expect(git(['bundle', 'list-heads', bundle])).toContain('refs/heads/main');
    git(['clone', '-q', '--mirror', bundle, join(root, 'restored.git')]);
    expect(git(['--git-dir', join(root, 'restored.git'), 'log', '--format=%s', 'main'])).toBe(
      'note of alice\n'
    );
  });

  it('snapshot: a user folder that goes after the listing of the data folder is left out', async () => {
    // The listing of the data folder comes in a fixed order, then the folder of bob goes before the walk
    // opens it. The snapshot ends with exit 0, and bob is not in the archive.
    vanish = (dir) => {
      if (dir === data) rmSync(join(data, 'bob'), { recursive: true, force: true });
    };
    const got = await run(['snapshot']);
    expect(got.code).toBe(0);
    const names = execFileSync('tar', ['-tf', got.archive]).toString();
    expect(names).toContain('alice/notes/sqlite/lite/db.sqlite');
    expect(names).toContain('_global/notes/sqlite/lite/db.sqlite');
    expect(names).not.toContain('bob');
  });
});

describe('ops delete-user', () => {
  it('removes one user only, prints paths and bytes, leaves a link target', async () => {
    const got = await run(['delete-user', 'alice', '--yes', '--files-only']);
    expect(got.code).toBe(0);
    expect(got.err).toMatch(/^removed alice\/notes\/sqlite\/lite \d+ bytes$/m);
    expect(got.err).toMatch(/^removed alice \d+ bytes in all$/m);
    expect(got.out).toBe('');
    expect(got.err).toContain('NOT covered');
    expect(existsSync(join(data, 'alice'))).toBe(false);
    expect(existsSync(join(data, 'bob', 'notes', 'sqlite', 'lite', 'db.sqlite'))).toBe(true);
    expect(existsSync(join(data, '_global', 'notes'))).toBe(true);
    expect(existsSync(join(root, 'outside', 'secret.txt'))).toBe(true);
  });

  it('needs --yes and --files-only (postgres rows are not covered)', async () => {
    expect((await run(['delete-user', 'alice', '--files-only'])).code).toBe(1);
    const got = await run(['delete-user', 'alice', '--yes']);
    expect([got.code, got.err.includes('--files-only')]).toEqual([1, true]);
    expect(existsSync(join(data, 'alice'))).toBe(true);
  });

  it('refuses while the data service answers on its port', async () => {
    const server: Server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    const port = typeof address === 'object' && address ? String(address.port) : '0';
    const got = await run(['delete-user', 'alice', '--yes', '--files-only'], { PORT: port });
    server.close();
    expect([got.code, got.err.includes('stop it first')]).toEqual([1, true]);
    expect(existsSync(join(data, 'alice'))).toBe(true);
  });

  it('refuses path attacks, _global and a planted link, and an unknown command', async () => {
    symlinkSync(join(root, 'outside'), join(data, 'mallory'));
    for (const user of ['..', '/', 'a/b', '../bob', '_global', '', '.', 'mallory'])
      for (const command of ['export-user', 'delete-user'])
        expect((await run([command, user, '--yes', '--files-only'])).code).toBe(1);
    expect((await run(['rebalance'])).code).toBe(1);
    expect(existsSync(join(root, 'outside', 'secret.txt'))).toBe(true);
    expect(existsSync(join(data, 'bob'))).toBe(true);
    expect(existsSync(join(data, '_global'))).toBe(true);
  });
});

describe('ops runOps', () => {
  it('refuses the options of split-git for the other commands before anything runs, and removes nothing', async () => {
    const db = join(data, 'alice', 'notes', 'sqlite', 'lite', 'db.sqlite');
    for (const [args, option] of [
      [['delete-user', 'alice', '--yes', '--dry-run'], 'dry-run'],
      [['delete-user', 'alice', '--yes', '--copy'], 'copy'],
      [['delete-user', 'alice', '--yes', '--back-sync'], 'back-sync'],
      [['delete-user', 'alice', '--yes', '--from', join(root, 'old.git')], 'from'],
      [['export-user', 'alice', '--ext', 'memory'], 'ext'],
      [['snapshot', '--dry-run'], 'dry-run'],
    ] as const) {
      const got = await run([...args]);
      expect([got.code, got.err.includes(`Unknown option '--${option}'`)]).toEqual([1, true]);
      expect(got.out).toBe('');
    }
    expect(existsSync(join(data, 'alice'))).toBe(true);
    expect(existsSync(db)).toBe(true);
    const check = new DatabaseSync(db).prepare('SELECT count(*) AS n FROM t').get();
    expect(check?.['n']).toBe(3);
  });
});

describe('ops delete-user and a name that goes during the walk', () => {
  it('a file gone after its listing counts 0, and the walk goes on with the next entry', async () => {
    const lite = join(data, 'alice', 'notes', 'sqlite', 'lite');
    writeFileSync(join(lite, 'zkept'), '12');
    // The listing of the lite folder comes in a fixed order, then the file goes before its size is read:
    // what the service does meanwhile. zkept, which sorts after it, is still counted.
    vanish = (dir) => {
      if (dir === lite) rmSync(join(lite, 'db.sqlite'), { force: true });
    };
    const got = await run(['delete-user', 'alice', '--yes', '--files-only']);
    expect(got.code).toBe(0);
    expect(got.err).toMatch(/^removed alice\/notes\/sqlite\/lite 2 bytes$/m);
    expect(got.err).toMatch(/^removed alice \d+ bytes in all$/m);
    expect(existsSync(join(data, 'alice'))).toBe(false);
    expect(existsSync(join(root, 'outside', 'secret.txt'))).toBe(true);
  });

  it('a folder gone after its listing counts 0, is not printed, and the walk goes on', async () => {
    mkdirSync(join(data, 'alice', 'notes', 'zafter', 'last'), { recursive: true });
    writeFileSync(join(data, 'alice', 'notes', 'zafter', 'last', 'zafile'), '12');
    const notes = join(data, 'alice', 'notes');
    // The listing of the notes folder comes in a fixed order, then the sqlite folder goes before the walk
    // opens it: what a rename into place does meanwhile. zafter, which sorts after it, is still walked.
    vanish = (dir) => {
      if (dir === notes) rmSync(join(notes, 'sqlite'), { recursive: true, force: true });
    };
    const got = await run(['delete-user', 'alice', '--yes', '--files-only']);
    expect(got.code).toBe(0);
    expect(got.err).toContain('removed alice/notes/zafter/last 2 bytes');
    expect(got.err).not.toContain('alice/notes/sqlite');
    expect(existsSync(join(data, 'alice'))).toBe(false);
  });

  it('an error that is not a gone entry stops the command', async () => {
    refuse = true;
    const got = await run(['delete-user', 'alice', '--yes', '--files-only']);
    expect([got.code, got.err.includes('the listing is refused for the test')]).toEqual([1, true]);
    expect(existsSync(join(data, 'alice'))).toBe(true);
  });
});

describe('ops delete-user and a folder that cannot be read', () => {
  it('an I/O error at the check of found stops the command before the close', async () => {
    const s = await stubService();
    try {
      // Only a missing entry is gone: an I/O error on the user folder is an error, not an answer.
      failLstat = (path) => {
        if (path === join(data, 'alice'))
          throw Object.assign(new Error('the folder cannot be read for the test'), { code: 'EIO' });
      };
      const got = await run(['delete-user', 'alice', '--yes', '--files-only'], s.env);
      expect([got.code, got.err.includes('the folder cannot be read for the test')]).toEqual([
        1,
        true,
      ]);
      expect(s.asked).toEqual([]);
      expect(existsSync(join(data, 'alice'))).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('an I/O error at the check before the removal stops the command and releases the user', async () => {
    const s = await stubService();
    try {
      // The walk reads the folder twice (found, then the removal check): the error is on the second read.
      let looks = 0;
      failLstat = (path) => {
        if (path === join(data, 'alice') && (looks += 1) >= 2)
          throw Object.assign(new Error('the folder cannot be read for the test'), { code: 'EIO' });
      };
      const got = await run(['delete-user', 'alice', '--yes', '--files-only'], s.env);
      expect([got.code, got.err.includes('the folder cannot be read for the test')]).toEqual([
        1,
        true,
      ]);
      expect(s.asked).toEqual(['close alice', 'release alice']);
      expect(existsSync(join(data, 'alice'))).toBe(true);
    } finally {
      await s.close();
    }
  });
});

describe('ops delete-migration', () => {
  const last = '002-second.sql';
  const ran =
    'refused: 002-second.sql ran in the database of alice; remove nothing, and post a new migration instead';
  const globalRefusal =
    'refused: the global database of notes and lite cannot be closed while the service runs; stop the data service first';
  const storedDir = () => join(data, '_migrations', 'notes', 'lite');

  it('the dry run prints the version of each holder and what would go, and parks nobody', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    versioned('alice', 1);
    versioned('bob', 1);
    await withService(async (s) => {
      const got = await run(['delete-migration', 'notes', 'lite', last, '--dry-run'], s.env);
      expect(got.code).toBe(0);
      expect(got.err.split('\n')).toEqual([
        'alice user_version 1',
        'bob user_version 1',
        expect.stringMatching(
          /^would remove _migrations\/notes\/lite\/002-second\.sql \(\d+ bytes\), the last of 2 files$/
        ),
        '',
      ]);
      expect(existsSync(join(storedDir(), last))).toBe(true);
      expect(s.asked).toEqual([]);
    });
  });

  it('the real run parks each holder, removes the last file, and releases the holders', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    await withService(async (s) => {
      const got = await run(['delete-migration', 'notes', 'lite', last, '--yes'], s.env);
      expect(got.code).toBe(0);
      expect(s.asked).toEqual(['close alice', 'close bob', 'release alice', 'release bob']);
      expect(existsSync(join(storedDir(), last))).toBe(false);
      expect(existsSync(join(storedDir(), '001-first.sql'))).toBe(true);
      expect(got.err.split('\n').at(-2)).toMatch(
        /^removed _migrations\/notes\/lite\/002-second\.sql \d+ bytes$/
      );
    });
  });

  it('refuses when a holder ran the file, in the dry run too, removes nothing, and releases the holders', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    versioned('alice', 2);
    await withService(async (s) => {
      const dry = await run(['delete-migration', 'notes', 'lite', last, '--dry-run'], s.env);
      expect([dry.code, dry.err.includes(ran)]).toEqual([1, true]);
      expect(s.asked).toEqual([]);
      const got = await run(['delete-migration', 'notes', 'lite', last, '--yes'], s.env);
      expect([got.code, got.err.includes(ran)]).toEqual([1, true]);
      expect(existsSync(join(storedDir(), last))).toBe(true);
      expect(s.asked).toEqual(['close alice', 'close bob', 'release alice', 'release bob']);
    });
  });

  it('refuses a file that is not last, one that is not stored, and a database with no folder', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    const early = await run(['delete-migration', 'notes', 'lite', '001-first.sql', '--dry-run']);
    expect(early.code).toBe(1);
    expect(early.err).toContain(
      'refused: 001-first.sql is not the last stored migration: 002-second.sql is; remove that one first'
    );
    const held = await run(['delete-migration', 'notes', 'lite', '003-missing.sql', '--yes']);
    expect(held.code).toBe(1);
    expect(held.err).toContain('refused: 003-missing.sql is not stored for notes and lite');
    const none = await run(['delete-migration', 'notes', 'other', '001-first.sql', '--dry-run']);
    expect(none.code).toBe(1);
    expect(none.err).toContain('refused: no stored migration of notes for the database other');
    const bad = await run(['delete-migration', 'notes', 'Lite', '001-first.sql', '--dry-run']);
    expect([bad.code, bad.err.includes('refused: the database name is not')]).toEqual([1, true]);
    expect(existsSync(join(storedDir(), last))).toBe(true);
  });

  it('removes the folder of the database with its last file', async () => {
    stored('notes', 'lite', ['001-first.sql']);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    await withService(async (s) => {
      const got = await run(['delete-migration', 'notes', 'lite', '001-first.sql', '--yes'], s.env);
      expect(got.code).toBe(0);
      expect(existsSync(storedDir())).toBe(false);
      expect(existsSync(join(data, '_migrations', 'notes'))).toBe(true);
      expect(s.asked).toEqual(['close alice', 'close bob', 'release alice', 'release bob']);
    });
  });

  it('refuses the global database while the service answers, and goes on when the port is stopped', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    const server: Server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    const port = typeof address === 'object' && address ? String(address.port) : '0';
    await withService(async (s) => {
      // The dry run refuses the same way, and with the port stopped the run goes on.
      const opts = { PORT: port, ...s.env };
      const live = await run(['delete-migration', 'notes', 'lite', last, '--yes'], opts);
      const dry = await run(['delete-migration', 'notes', 'lite', last, '--dry-run'], opts);
      server.close();
      expect([live.code, live.err.includes(globalRefusal)]).toEqual([1, true]);
      expect([dry.code, dry.err.includes(globalRefusal)]).toEqual([1, true]);
      expect(s.asked).toEqual([]);
      expect(existsSync(join(storedDir(), last))).toBe(true);
      const stopped = await run(['delete-migration', 'notes', 'lite', last, '--yes']);
      expect(stopped.code).toBe(0);
      expect(stopped.err).toContain('_global user_version 0');
      expect(existsSync(join(storedDir(), last))).toBe(false);
    });
  });

  it('needs exactly one of --yes and --dry-run, and refuses the options of split-git and a fourth name', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    const noFlag = await run(['delete-migration', 'notes', 'lite', last]);
    expect(noFlag.code).toBe(1);
    expect(noFlag.err).toContain('refused: delete-migration needs --yes or --dry-run');
    const both = await run(['delete-migration', 'notes', 'lite', last, '--yes', '--dry-run']);
    expect(both.code).toBe(1);
    expect(both.err).toContain('refused: delete-migration needs --yes or --dry-run');
    const from = await run([
      'delete-migration',
      'notes',
      'lite',
      last,
      '--yes',
      '--from',
      join(root, 'old.git'),
    ]);
    expect(from.code).toBe(1);
    expect(from.err).toContain("Unknown option '--from'");
    const extra = await run(['delete-migration', 'notes', 'lite', last, '003-x.sql', '--yes']);
    expect(extra.code).toBe(1);
    expect(extra.err).toContain('refused: unexpected argument 003-x.sql');
    expect(existsSync(join(storedDir(), last))).toBe(true);
  });

  it('takes a second look before the removal: a file that landed meanwhile refuses it', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    // The hook runs after each listing of a folder: the third file lands after the first look of the command.
    vanish = (listed) => {
      if (listed === storedDir()) writeFileSync(join(storedDir(), '003-third.sql'), '-- 003\n');
    };
    await withService(async (s) => {
      const got = await run(['delete-migration', 'notes', 'lite', last, '--yes'], s.env);
      expect(got.code).toBe(1);
      expect(got.err).toContain(
        'refused: 002-second.sql is not the last stored migration: 003-third.sql is; remove that one first'
      );
      expect(existsSync(join(storedDir(), last))).toBe(true);
      expect(s.asked).toEqual(['close alice', 'close bob', 'release alice', 'release bob']);
    });
  });

  it('refuses a staging folder, in the dry run and the real run, and removes nothing', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    mkdirSync(join(data, '_migrations', 'notes', '.stage-crash'));
    await withService(async (s) => {
      for (const flag of ['--dry-run', '--yes'] as const) {
        const got = await run(['delete-migration', 'notes', 'lite', last, flag], s.env);
        expect(got.code).toBe(1);
        expect(got.err).toContain(
          'refused: a post of migrations is in flight for notes, or a crash left its staging folder; the service removes it at its start'
        );
      }
      // Refused before the parks: nobody is parked for it, and nothing is removed.
      expect(s.asked).toEqual([]);
      expect(existsSync(join(storedDir(), last))).toBe(true);
    });
  });

  it('refuses a holder that appeared after the first listing, and releases the holders', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    rmSync(join(data, '_global'), { recursive: true, force: true });
    // The stub makes the database of carol when it closes alice: carol is not in the first listing.
    const s = await stubService((user) => {
      if (user === 'alice') sqlite('carol', 'notes', 0).close();
    });
    try {
      const got = await run(['delete-migration', 'notes', 'lite', last, '--yes'], s.env);
      expect(got.code).toBe(1);
      expect(got.err).toContain(
        'refused: the database of carol was made during the run, and nothing was read of it; run the command again'
      );
      expect(existsSync(join(storedDir(), last))).toBe(true);
      expect(s.asked).toEqual(['close alice', 'close bob', 'release alice', 'release bob']);
    } finally {
      await s.close();
    }
  });

  it('refuses a stray entry beside the stored files, in the dry run and the real run', async () => {
    stored('notes', 'lite', ['001-first.sql', last]);
    writeFileSync(join(storedDir(), 'notes.txt'), 'note');
    for (const flag of ['--dry-run', '--yes'] as const) {
      const got = await run(['delete-migration', 'notes', 'lite', last, flag]);
      expect(got.code).toBe(1);
      expect(got.err).toContain(
        'refused: notes.txt is not a stored migration file, and the service refuses the folder of notes and lite while it is there'
      );
    }
    expect(existsSync(join(storedDir(), last))).toBe(true);
  });
});
