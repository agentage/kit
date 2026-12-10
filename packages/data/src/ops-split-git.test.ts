import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runOps } from './ops-commands.js';

let root = '';
let data = '';
let old = '';
const git = (args: string[], cwd = root) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString();
const shaOf = (repo: string, ref: string) => git(['--git-dir', repo, 'rev-parse', ref]).trim();
const [ALICE, BOB] = ['refs/vaults/alice/notes', 'refs/vaults/bob/main'];
const STATE = 'refs/users/alice/state';

// One commit with the given files, pushed into the old repo at ref: a parentless commit, as the state of memory.
const put = (ref: string, files: Record<string, string>): string => {
  const work = join(root, 'work', ref.replaceAll('/', '_'));
  mkdirSync(work, { recursive: true });
  git(['init', '-q', '-b', 'main', work]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  git(['add', '.'], work);
  git(['commit', '-q', '-m', ref], work);
  git(['push', '-q', old, `HEAD:${ref}`], work);
  return shaOf(old, ref);
};
const seed = () => ({
  head: put(`${ALICE}/heads/main`, { 'note.md': 'alice notes\n' }),
  conflict: put(`${ALICE}/conflicts/notes/1700000000000`, { 'note.md': 'theirs\n' }),
  state: put(STATE, { 'user.json': '{"seen":1}' }),
  bob: put(`${BOB}/heads/main`, { 'note.md': 'bob main\n' }),
});

// The report of the command on stdout.
type Report = {
  users: number;
  vaults: number;
  heads: number;
  conflicts: number;
  state: number;
  leftOut: number;
  byUser: string[];
  refused: { ref: string; why: string }[];
};
const run = async (args: string[]) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const err: Buffer[] = [];
  const out: Buffer[] = [];
  stderr.on('data', (c: Buffer) => err.push(c));
  stdout.on('data', (c: Buffer) => out.push(c));
  const code = await runOps(args, { env: { AGENTAGE_DATA_DIR: data }, stdout, stderr });
  return {
    code,
    err: Buffer.concat(err).toString(),
    out: Buffer.concat(out).toString(),
    json: () => JSON.parse(Buffer.concat(out).toString()) as Report,
  };
};
const split = (...flags: string[]) =>
  run(['split-git', '--from', old, '--ext', 'memory', ...flags]);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'data-split-'));
  data = join(root, 'data');
  old = join(root, 'old.git');
  git(['init', '-q', '--bare', old]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('ops split-git --dry-run', () => {
  it('counts the refs, one line by user, and names what the kit refuses and what is left out; nothing is written', async () => {
    const first = seed();
    put('refs/heads/main', { README: 'the shared repo itself\n' });
    put('refs/vaults/-dash/v/heads/main', { 'note.md': 'a user id with a dash first\n' });
    put('refs/vaults/alice/bad.name/heads/main', { 'note.md': 'a vault with a dot\n' });
    const got = await split('--dry-run');
    expect(got.code).toBe(1);
    expect(got.json()).toEqual({
      users: 2,
      vaults: 2,
      heads: 2,
      conflicts: 1,
      state: 1,
      leftOut: 1,
      byUser: [
        'alice vaults=1 heads=1 conflicts=1 state=1',
        'bob vaults=1 heads=1 conflicts=0 state=0',
      ],
      refused: [
        {
          ref: 'refs/vaults/-dash/v/heads/main',
          why: 'user -dash is not a user id of the data folder',
        },
        {
          ref: 'refs/vaults/alice/bad.name/heads/main',
          why: 'vault bad.name is not a repo name of the kit',
        },
      ],
    });
    expect(got.err).toBe('');
    // Nothing is written: the old repo is as it was, and the data folder is not there.
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(first.head);
    expect(existsSync(data)).toBe(false);
  });

  it('is exit 0 with names that the kit admits', async () => {
    seed();
    const got = await split('--dry-run');
    expect([got.code, got.json().refused]).toEqual([0, []]);
    expect(got.json()).toMatchObject({ users: 2, vaults: 2, heads: 2, conflicts: 1, state: 1 });
  });

  it('needs --dry-run, a bare repo outside the data folder, and an extension id that is a folder name', async () => {
    seed();
    const one = (args: string[]) => run(['split-git', ...args]);
    for (const [args, text] of [
      [['--from', old, '--ext', 'memory'], 'refused: give --dry-run'],
      [['--ext', 'memory', '--dry-run'], '--from <the bare repo of the old store> is needed'],
      [['--from', old, '--dry-run'], '--ext <the id of the extension> is needed'],
      [['--from', old, '--ext', 'bad.name', '--dry-run'], 'the extension id is not a folder name'],
      [['--from', data, '--ext', 'memory', '--dry-run'], 'the old repo is inside the data folder'],
      [['--from', join(root, 'nowhere'), '--ext', 'memory', '--dry-run'], 'is not a bare repo'],
      [['--from', root, '--ext', 'memory', '--dry-run'], 'is not a bare repo'],
    ] as const) {
      const got = await one([...args]);
      expect([got.code, got.err.includes(text), got.out]).toEqual([1, true, '']);
    }
  });
});
