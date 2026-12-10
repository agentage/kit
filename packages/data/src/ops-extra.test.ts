import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runOps } from './ops-commands.js';
import { serviceLive } from './ops-socket.js';

let root = '';
let data = '';

const run = async (args: string[], env: Record<string, string> = {}) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const chunks: Buffer[] = [];
  const err: Buffer[] = [];
  stdout.on('data', (c: Buffer) => chunks.push(c));
  stderr.on('data', (c: Buffer) => err.push(c));
  // No service of these tests is on that socket: the default path is shared by every service of one machine.
  const env2 = {
    AGENTAGE_DATA_DIR: data,
    PORT: '1',
    AGENTAGE_DATA_OPS_SOCKET: join(root, 'ops.sock'),
    ...env,
  };
  const code = await runOps(args, { env: env2, stdout, stderr });
  return { code, err: Buffer.concat(err).toString(), tar: Buffer.concat(chunks) };
};

const members = async (args = ['snapshot']) => {
  const got = await run(args);
  const file = join(root, 'out.tar');
  writeFileSync(file, got.tar);
  const names = got.code === 0 ? execFileSync('tar', ['-tf', file]).toString().trim() : '';
  return { ...got, names: names.split('\n') };
};

const bareRepo = (name: string, commit: boolean) => {
  const dir = join(data, 'alice', 'memory', 'git', name);
  mkdirSync(dir, { recursive: true });
  const git = (a: string[], cwd: string) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd });
  git(['init', '-q', '--bare', '-b', 'main', 'repo.git'], dir);
  if (!commit) return join(dir, 'repo.git');
  const work = join(root, `work-${name}`);
  git(['clone', '-q', join(dir, 'repo.git'), work], root);
  git(['commit', '-q', '--allow-empty', '-m', 'x'], work);
  git(['push', '-q', 'origin', 'HEAD:main'], work);
  return join(dir, 'repo.git');
};

const listening = (onConnect: (s: Socket) => void) =>
  new Promise<{ server: Server; port: string }>((done) => {
    const server = createServer(onConnect);
    server.listen(0, '127.0.0.1', () => {
      const a = server.address();
      done({ server, port: String(typeof a === 'object' && a ? a.port : 0) });
    });
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'data-ops-x-'));
  data = join(root, 'data');
  mkdirSync(data);
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe('ops snapshot layout', () => {
  it('includes _migrations, and gives a repo with no ref no bundle', async () => {
    mkdirSync(join(data, '_migrations'));
    writeFileSync(join(data, '_migrations', 'a.sql'), 'select 1');
    bareRepo('empty', false);
    bareRepo('full', true);
    const got = await members();
    expect(got.names).toContain('_migrations/a.sql');
    expect(got.names).toContain('alice/memory/git/full.bundle');
    expect(got.names.some((n) => n.includes('empty'))).toBe(false);
  });

  it('refuses a repo with alternates', async () => {
    const repo = bareRepo('full', true);
    writeFileSync(join(repo, 'objects', 'info', 'alternates'), '/elsewhere/objects\n');
    const got = await members();
    expect(got.code).toBe(1);
    expect(got.err).toContain('alternates');
  });

  it('gives no member for a sqlite folder without db.sqlite, or for a dot name at any depth', async () => {
    mkdirSync(join(data, 'alice', 'notes', 'sqlite', 'lite'), { recursive: true });
    const hidden = join(data, 'alice', 'notes', 'sqlite', '.tmp');
    mkdirSync(hidden);
    new DatabaseSync(join(hidden, 'db.sqlite')).close();
    const got = await members();
    expect(got.code).toBe(0);
    expect(got.names.filter((n) => n.includes('alice') || n.includes('.tmp'))).toEqual([]);
  });
});

describe('ops arguments', () => {
  it('refuses an extra positional argument and an unknown flag, and changes nothing', async () => {
    mkdirSync(join(data, 'alice'));
    const bad = [
      ['delete-user', 'alice', 'bob', '--yes', '--files-only'],
      ['export-user', 'alice', 'bob'],
      ['snapshot', 'alice'],
      ['snapshot', '--all'],
      ['delete-user', 'alice', '--yes', '--files-only', '--force'],
    ];
    for (const args of bad) expect((await run(args)).code).toBe(1);
    expect(existsSync(join(data, 'alice'))).toBe(true);
  });
});

describe('serviceLive fails closed', () => {
  it('is false only for a refused connection', async () => {
    const { server, port } = await listening(() => undefined);
    await new Promise((done) => server.close(done));
    expect(await serviceLive({ PORT: port })).toBe(false);
  });

  it('is true for a reset, a non-HTTP answer and an invalid PORT', async () => {
    const reset = await listening((s) => s.destroy());
    const junk = await listening((s) => s.end('not http\r\n\r\n'));
    expect(await serviceLive({ PORT: reset.port })).toBe(true);
    expect(await serviceLive({ PORT: junk.port })).toBe(true);
    for (const bad of ['abc', '', '80/x', '99999999'])
      expect(await serviceLive({ PORT: bad })).toBe(true);
    reset.server.close();
    junk.server.close();
  });

  it('delete-user refuses on a reset', async () => {
    mkdirSync(join(data, 'alice'));
    const reset = await listening((s) => s.destroy());
    const got = await run(['delete-user', 'alice', '--yes', '--files-only'], { PORT: reset.port });
    reset.server.close();
    expect([got.code, got.err.includes('stop it first')]).toEqual([1, true]);
    expect(existsSync(join(data, 'alice'))).toBe(true);
  });
});
