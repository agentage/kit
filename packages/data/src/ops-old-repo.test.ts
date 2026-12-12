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
const ref = (user: string, vault = 'notes') => `refs/vaults/${user}/${vault}/heads/main`;

// One parentless commit with one file, pushed into the old repo.
const put = (name: string, file: string, text: string): string => {
  const work = join(root, 'work', name.replaceAll('/', '_'));
  mkdirSync(work, { recursive: true });
  git(['init', '-q', '-b', 'main', work]);
  writeFileSync(join(work, file), text);
  git(['add', '.'], work);
  git(['commit', '-q', '-m', name], work);
  git(['push', '-q', old, `HEAD:${name}`], work);
  return git(['--git-dir', old, 'rev-parse', name]).trim();
};
const seed = () => ({
  alice: put(ref('alice'), 'note.md', 'alice private\n'),
  state: put('refs/users/alice/state', 'user.json', '{"alice":1}'),
  longer: put(ref('alice-x'), 'note.md', 'alice-x private\n'),
  bob: put(ref('bob'), 'note.md', 'bob private\n'),
});
const refsOf = (user: string) =>
  git(['--git-dir', old, 'for-each-ref'])
    .split('\n')
    .filter((l) => l.includes(`/${user}/`));
const has = (sha: string) => {
  try {
    git(['--git-dir', old, 'cat-file', '-e', sha]);
    return true;
  } catch {
    return false;
  }
};

const run = async (args: string[]) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const err: Buffer[] = [];
  stderr.on('data', (c: Buffer) => err.push(c));
  const code = await runOps(args, { env: { AGENTAGE_DATA_DIR: data }, stdout, stderr });
  return { code, err: Buffer.concat(err).toString() };
};
const del = (user: string, ...more: string[]) =>
  run(['delete-user', user, '--yes', '--files-only', ...more]);
const delOld = (user: string, from = old) => del(user, '--from', from, '--ext', 'memory');
const split = (...flags: string[]) =>
  run(['split-git', '--from', old, '--ext', 'memory', ...flags]);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'data-old-'));
  data = join(root, 'data');
  old = join(root, 'old.git');
  git(['init', '-q', '--bare', old]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('ops delete-user with the old repo', () => {
  it('removes the refs and the objects of that user in the old repo, and no other user', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // A vault of the user that exists in the old repo only.
    const lone = put(ref('alice', 'dropped'), 'lone.md', 'alice dropped vault\n');
    const [bobBefore, longerBefore] = [refsOf('bob'), refsOf('alice-x')];
    const got = await delOld('alice');
    expect(got.code).toBe(0);
    expect(got.err).toContain(`removed 3 refs of alice from the old repo ${old}`);
    expect(got.err).toContain('"audit":"delete-user-old-repo"');
    expect(refsOf('alice')).toEqual([]);
    expect(existsSync(join(data, 'alice'))).toBe(false);
    expect(refsOf('bob')).toEqual(bobBefore);
    expect(refsOf('alice-x')).toEqual(longerBefore);
    for (const sha of [s.alice, s.state, lone]) expect(has(sha)).toBe(false);
    for (const sha of [s.bob, s.longer]) expect(has(sha)).toBe(true);
    expect(git(['--git-dir', old, 'fsck', '--strict'])).toBe('');
  });

  it('is idempotent: a second run removes 0 refs and exits 0', async () => {
    seed();
    expect((await delOld('alice')).code).toBe(0);
    const bobBefore = refsOf('bob');
    const again = await delOld('alice');
    expect(again.code).toBe(0);
    expect(again.err).toContain('removed 0 refs of alice from the old repo');
    expect(refsOf('bob')).toEqual(bobBefore);
  });

  it('says so and removes the data of the user when the old repo is not there', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    const missing = join(root, 'gone.git');
    const got = await delOld('alice', missing);
    expect(got.code).toBe(0);
    expect(got.err).toContain(`old repo ${missing} is not there: its refs are not removed`);
    expect(existsSync(join(data, 'alice'))).toBe(false);
    expect(refsOf('alice')).toHaveLength(2);
  });

  it('works on a path with a space and a quote', async () => {
    old = join(root, `o l'd "x".git`);
    git(['init', '-q', '--bare', old]);
    seed();
    const got = await delOld('alice');
    expect(got.code).toBe(0);
    expect(refsOf('alice')).toEqual([]);
    expect(refsOf('bob')).toHaveLength(1);
  });

  it('keeps a deleted user out of the old repo after a back-sync', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    expect((await delOld('alice')).code).toBe(0);
    const bobBefore = refsOf('bob');
    const back = await split('--back-sync');
    expect(back.code).toBe(0);
    expect(back.err).toContain('back-sync: 0 refs pushed');
    expect(refsOf('alice')).toEqual([]);
    expect(refsOf('bob')).toEqual(bobBefore);
  });

  it('refuses before any removal: one of --from and --ext, or an old repo inside the data folder', async () => {
    seed();
    mkdirSync(join(data, 'alice', 'memory'), { recursive: true });
    expect((await del('alice', '--from', old)).err).toContain('--from and --ext come together');
    const inside = join(data, 'inside.git');
    git(['init', '-q', '--bare', inside]);
    const got = await delOld('alice', inside);
    expect(got.code).toBe(1);
    expect(got.err).toContain('the old repo is inside the data folder');
    expect(existsSync(join(data, 'alice'))).toBe(true);
    expect(refsOf('alice')).toHaveLength(2);
  });
});
