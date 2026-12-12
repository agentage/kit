import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runOps } from './ops-commands.js';
import { differencesOf, planOf, refs } from './ops-split-git.js';
import { gitIn } from './ops-tree.js';
import type * as tree from './ops-tree.js';

// A test drops a hook in here and the mocked gitIn runs it after the first list of the old repo or the
// first fetch of a run: a change of the old repo at that moment is deterministic.
const hooks = vi.hoisted(() => ({
  afterList: [] as (() => void)[],
  afterFetch: [] as (() => void)[],
  beforePush: [] as (() => void)[],
  calls: [] as string[][],
}));

let root = '';
let data = '';
let old = '';
const WHO = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
const git = (args: string[], cwd = root, input?: string) =>
  execFileSync('git', [...WHO, ...args], { cwd, input }).toString();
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

// The extension writes after the cut: one commit on top of the value the repo of the split holds, pushed into
// it, since the config of the service admits a fast-forward only. A ref the repo does not hold yet, a new
// branch or the head of a hand-made vault, gets a parentless commit.
const move = (repo: string, ref: string, files: Record<string, string>): string => {
  const work = join(root, 'ext', `${basename(dirname(repo))}-${ref.replaceAll('/', '_')}`);
  mkdirSync(work, { recursive: true });
  git(['init', '-q', '-b', 'main', work]);
  if (git(['--git-dir', repo, 'for-each-ref', '--format=%(objectname)', ref]).trim()) {
    git(['fetch', '-q', repo, ref], work);
    git(['checkout', '-q', '-B', 'main', 'FETCH_HEAD'], work);
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
  git(['add', '.'], work);
  git(['commit', '-q', '-m', ref], work);
  git(['push', '-q', repo, `HEAD:${ref}`], work);
  return shaOf(repo, ref);
};
const seed = () => ({
  head: put(`${ALICE}/heads/main`, { 'note.md': 'alice notes\n' }),
  conflict: put(`${ALICE}/conflicts/notes/1700000000000`, { 'note.md': 'theirs\n' }),
  state: put(STATE, { 'user.json': '{"seen":1}' }),
  bob: put(`${BOB}/heads/main`, { 'note.md': 'bob main\n' }),
});

// gitIn keeps the real git; a hook of a test runs after the first list of the old repo or the first fetch.
vi.mock('./ops-tree.js', async (): Promise<typeof tree> => {
  const real = (await vi.importActual('./ops-tree.js')) as typeof tree;
  return {
    ...real,
    gitIn: async (...args: Parameters<typeof real.gitIn>) => {
      const [at, cmd] = args;
      hooks.calls.push(cmd);
      if (cmd.includes('push')) hooks.beforePush.splice(0).forEach((h) => h());
      const out = await real.gitIn(...args);
      if (cmd.includes('for-each-ref') && at === old) hooks.afterList.splice(0).forEach((h) => h());
      if (cmd.includes('fetch')) hooks.afterFetch.splice(0).forEach((h) => h());
      return out;
    },
  };
});

// The report of the command on stdout: the counts, then what each mode adds.
type Report = {
  users: number;
  vaults: number;
  heads: number;
  conflicts: number;
  state: number;
  leftOut: number;
  leftOutRefs: string[];
  over: string[];
  byUser: string[];
  refused: { ref: string; why: string }[];
  copies?: number;
  differences?: number;
  different?: string[];
  stale?: string[];
  removed?: number;
  same?: number;
  pushed?: number;
  kept?: number;
  keptRefs?: string[];
  dryRun?: boolean;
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
// The io of a direct call of planOf or differencesOf: its writes go nowhere.
const plainIo = () => ({
  env: { AGENTAGE_DATA_DIR: data },
  stdout: new PassThrough(),
  stderr: new PassThrough(),
});
const repoOf = (user: string, vault: string) =>
  join(data, user, 'memory', 'git', 'vaults', vault, 'repo.git');
const stateOf = (user: string) => join(data, user, 'memory', 'git', 'state', 'repo.git');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'data-split-'));
  data = join(root, 'data');
  old = join(root, 'old.git');
  hooks.afterList.length = 0;
  hooks.afterFetch.length = 0;
  hooks.beforePush.length = 0;
  hooks.calls.length = 0;
  git(['init', '-q', '--bare', old]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('ops split-git --dry-run', () => {
  it('counts the refs, one line by user, and names what the kit refuses and what is left out; nothing is written', async () => {
    const seed1 = seed();
    put('refs/heads/main', { README: 'the shared repo itself\n' });
    put('refs/vaults/-dash/v/heads/main', { 'note.md': 'a user id with a dash first\n' });
    put('refs/vaults/alice/bad.name/heads/main', { 'note.md': 'a vault with a dot\n' });
    // A name that git admits and the kit refuses, and the state of a user that is not in the data folder.
    put('refs/vaults/alice/notes/heads/notes+extra', { 'note.md': 'a plus in the name\n' });
    put('refs/users/_bad/state', { 'user.json': '{"seen":1}' });
    const got = await split('--dry-run');
    expect(got.code).toBe(1);
    expect(got.json()).toMatchObject({
      users: 2,
      vaults: 2,
      heads: 2,
      conflicts: 1,
      state: 1,
      leftOut: 1,
      leftOutRefs: ['refs/heads/main'],
      over: [],
    });
    expect(got.json().byUser).toEqual([
      'alice vaults=1 heads=1 conflicts=1 state=1',
      'bob vaults=1 heads=1 conflicts=0 state=0',
    ]);
    expect(got.json().refused).toEqual([
      {
        ref: 'refs/users/_bad/state',
        why: 'user _bad is not a user id of the data folder',
      },
      {
        ref: 'refs/vaults/-dash/v/heads/main',
        why: 'user -dash is not a user id of the data folder',
      },
      {
        ref: 'refs/vaults/alice/bad.name/heads/main',
        why: 'vault bad.name is not a repo name of the kit',
      },
      {
        ref: 'refs/vaults/alice/notes/heads/notes+extra',
        why: 'refs/vaults/alice/notes/heads/notes+extra is not a ref name of the kit',
      },
    ]);
    expect(existsSync(data)).toBe(false);
    expect(seed1.head).toBe(shaOf(old, `${ALICE}/heads/main`));
  });

  it('is exit 0 with names that the kit admits', async () => {
    seed();
    const got = await split('--dry-run');
    expect([got.code, got.err]).toEqual([0, '']);
    expect(got.json()).toMatchObject({ users: 2, vaults: 2, heads: 2, conflicts: 1, state: 1 });
  });

  it('refuses a link outside the data folder that points into it', async () => {
    seed();
    const inside = join(data, 'alice', 'memory', 'git', 'vaults', 'notes', 'repo.git');
    mkdirSync(inside, { recursive: true });
    git(['init', '-q', '--bare', inside]);
    symlinkSync(inside, join(root, 'planted.git'));
    const got = await run([
      'split-git',
      '--from',
      join(root, 'planted.git'),
      '--ext',
      'memory',
      '--dry-run',
    ]);
    expect([got.code, got.err.includes('the old repo is inside the data folder')]).toEqual([
      1,
      true,
    ]);
    expect(got.out).toBe('');
  });

  it('names a named repo and a user that are over the limits of the kit, from the plan', () => {
    const sha = 'a'.repeat(40);
    const line = (ref: string) => `${sha} ${ref}`;
    const repo = planOf(
      data,
      'memory',
      Array.from({ length: 1001 }, (_, i) => line(`refs/vaults/alice/notes/heads/r${i}`))
    );
    expect(repo.over).toEqual([
      `${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')}: 1001 refs, and the kit admits 1000 in one repo`,
    ]);
    const user = planOf(
      data,
      'memory',
      Array.from({ length: 1001 }, (_, i) => line(`refs/vaults/alice/v${i}/heads/main`))
    );
    expect(user.over).toEqual(['alice: 1001 named repos, and the kit admits 1000 for one user']);
    expect(user.refused).toEqual([]);
  });

  it('refuses a ref name over the length of a push, from the plan', () => {
    const name = `refs/vaults/alice/notes/heads/${'a'.repeat(200)}`;
    const plan = planOf(data, 'memory', [`${'a'.repeat(40)} ${name}`]);
    expect(plan.refused).toEqual([{ ref: name, why: `${name} is not a ref name of the kit` }]);
    expect(plan.over).toEqual([]);
  });

  it('reads the refs with a cap in bytes, and a read over the cap is refused', async () => {
    seed();
    const gone = (await gitIn(old, ['-C', old, 'for-each-ref'], 16).catch(
      (err: unknown) => err
    )) as Error | undefined;
    expect((gone as Error & { code?: string }).code).toBe('ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
    expect(gone?.message).toContain('git failed on');
    await expect(refs(old, plainIo(), 16)).rejects.toThrow(
      `refused: ${old} has more refs than one read holds`
    );
  });
});

describe('ops split-git --copy', () => {
  it('puts each ref into the repo of its user with its objects, as the service makes a repo: 0 differences', async () => {
    const s = seed();
    const got = await split('--copy');
    expect([got.code, got.err]).toMatchObject([0, expect.stringContaining('0 differences')]);
    expect(got.json()).toMatchObject({ copies: 3, differences: 0, refused: [] });
    const notes = repoOf('alice', 'notes');
    expect(shaOf(notes, 'refs/heads/main')).toBe(s.head);
    expect(git(['--git-dir', notes, 'show', 'main:note.md'])).toBe('alice notes\n');
    expect(shaOf(notes, 'refs/conflicts/notes/1700000000000')).toBe(s.conflict);
    expect(shaOf(repoOf('bob', 'main'), 'refs/heads/main')).toBe(s.bob);
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(s.state);
    expect(git(['--git-dir', stateOf('alice'), 'show', 'main:user.json'])).toBe('{"seen":1}');
    // The config is the one of the service, and no alternates: the objects are in the repo.
    const config = readFileSync(join(notes, 'config'), 'utf8');
    expect(config).toContain('bare = true');
    expect(config).toContain('denyNonFastForwards = true');
    expect(existsSync(join(notes, 'objects', 'info', 'alternates'))).toBe(false);
    // The ledger holds the value of each ref that the copy wrote.
    expect(JSON.parse(readFileSync(join(notes, 'split-git.json'), 'utf8'))).toEqual({
      'refs/heads/main': s.head,
      'refs/conflicts/notes/1700000000000': s.conflict,
    });
    expect(existsSync(join(data, 'alice', 'memory', 'git', 'state', 'split-git.json'))).toBe(false);
  });

  it('a second copy moves what changed in the old repo only, and a vault gone there goes here', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The old repo moves on: a new head, a new state, a new vault, and the vault of bob is gone.
    const [head, state] = [
      put(`${ALICE}/heads/main`, { 'note.md': 'alice notes, new\n' }),
      put(STATE, { 'user.json': '{"seen":2}' }),
    ];
    const second = put('refs/vaults/alice/second/heads/main', { 'note.md': 'second\n' });
    git(['--git-dir', old, 'update-ref', '-d', `${BOB}/heads/main`]);
    const got = await split('--copy');
    expect([got.code, got.json()]).toMatchObject([
      0,
      { copies: 3, differences: 0, heads: 2, conflicts: 1, state: 1 },
    ]);
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(head);
    expect(shaOf(repoOf('alice', 'second'), 'refs/heads/main')).toBe(second);
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(state);
    // The named repo of a vault that the old repo no longer has goes with its folder, named on stderr.
    expect(existsSync(join(data, 'bob', 'memory', 'git', 'vaults', 'main'))).toBe(false);
    expect(got.err).toContain(
      `removed ${join('bob', 'memory', 'git', 'vaults', 'main', 'repo.git')}: 1 refs`
    );
    expect(got.json()).toMatchObject({ removed: 1 });
    expect(shaOf(repoOf('alice', 'notes'), 'refs/conflicts/notes/1700000000000')).toBe(s.conflict);
  });

  it('refuses a repo with a ref and no ledger, before the first write, and leaves it as it is', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // A repo made by hand, with a ref and no split-git.json.
    mkdirSync(join(data, 'carol', 'memory', 'git', 'vaults', 'x'), { recursive: true });
    git(['init', '-q', '--bare', repoOf('carol', 'x')]);
    git(['--git-dir', old, 'push', '-q', repoOf('carol', 'x'), `${s.bob}:refs/heads/main`]);
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(got.err).toContain(
      `refused: refs/heads/main of ${join('carol', 'memory', 'git', 'vaults', 'x', 'repo.git')} holds ${s.bob.slice(0, 12)}, which no copy of split-git wrote`
    );
    expect(shaOf(repoOf('carol', 'x'), 'refs/heads/main')).toBe(s.bob);
    expect(existsSync(join(data, 'carol', 'memory', 'git', 'vaults', 'x'))).toBe(true);
    // The repos of the plan are not touched by the refused run.
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(s.state);
  });

  it('a state repo that the old repo no longer feeds loses its refs, and keeps its folder', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    git(['--git-dir', old, 'update-ref', '-d', STATE]);
    const got = await split('--copy');
    expect(got.code).toBe(0);
    expect(git(['--git-dir', stateOf('alice'), 'for-each-ref'])).toBe('');
    expect(existsSync(stateOf('alice'))).toBe(true);
    expect(got.err).toContain(
      `removed ${join('alice', 'memory', 'git', 'state', 'repo.git')}: 1 refs`
    );
    expect(got.json()).toMatchObject({ removed: 1, differences: 0 });
    // A third copy: the state repo holds no ref and keeps its folder, so nothing is counted or named.
    const again = await split('--copy');
    expect(again.code).toBe(0);
    expect(existsSync(stateOf('alice'))).toBe(true);
    expect(again.err.includes('removed ')).toBe(false);
    expect(again.json()).toMatchObject({ removed: 0, differences: 0 });
    // The state comes back in the old repo: the copy writes it with no refusal. The ledger of the state repo
    // says what the copy left, and that is no ref.
    const back = put(STATE, { 'user.json': '{"seen":3}' });
    const fourth = await split('--copy');
    expect([fourth.code, shaOf(stateOf('alice'), 'refs/heads/main')]).toEqual([0, back]);
  });

  it('empties the ledger of a state repo whose refs went before the run', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // A run stopped between the removal of the refs and the write of the ledger: the refs are gone, and
    // the ledger still names one.
    git(['--git-dir', old, 'update-ref', '-d', STATE]);
    git(['--git-dir', stateOf('alice'), 'update-ref', '-d', 'refs/heads/main']);
    const got = await split('--copy');
    expect([got.code, readFileSync(join(stateOf('alice'), 'split-git.json'), 'utf8')]).toEqual([
      0,
      '{}\n',
    ]);
    // The state comes back in the old repo: the copy writes it with no refusal.
    const back = put(STATE, { 'user.json': '{"seen":4}' });
    const again = await split('--copy');
    expect([again.code, shaOf(stateOf('alice'), 'refs/heads/main')]).toEqual([0, back]);
  });

  it('refuses a copy whose plan names no repo that is on the data folder', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // An old repo that lost each ref, then the old repo of another host: one ref of a user who is not here.
    for (const ref of git(['--git-dir', old, 'for-each-ref', '--format=%(refname)'])
      .trim()
      .split('\n'))
      git(['--git-dir', old, 'update-ref', '-d', ref]);
    for (const other of [false, true]) {
      if (other) put('refs/vaults/carol/notes/heads/main', { 'note.md': 'carol\n' });
      const got = await split('--copy');
      expect([got.code, got.err]).toMatchObject([
        1,
        expect.stringContaining(
          'refused: the old repo feeds no repo that is on the data folder, and 3 repos of the split hold a ledger'
        ),
      ]);
    }
    // Nothing went: the repos of the split are as the first copy left them.
    expect(shaOf(repoOf('bob', 'main'), 'refs/heads/main')).toBe(s.bob);
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(s.state);
  });

  it('counts one repo in the singular in the refusal of a plan that names no repo here', async () => {
    put(`${BOB}/heads/main`, { 'note.md': 'bob main\n' });
    expect((await split('--copy')).code).toBe(0);
    // One repo of the split holds a ledger. The old repo lost its ref and holds one of another user.
    git(['--git-dir', old, 'update-ref', '-d', `${BOB}/heads/main`]);
    put('refs/vaults/carol/notes/heads/main', { 'note.md': 'carol\n' });
    const got = await split('--copy');
    expect([got.code, got.err]).toMatchObject([
      1,
      expect.stringContaining('and 1 repo of the split holds a ledger'),
    ]);
  });

  it('keeps the folder of a named repo that no copy made, and refuses before the first write', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The service makes a named repo after the cut, and nobody pushes to it. The old repo feeds it no ref.
    git(['init', '-q', '--bare', repoOf('carol', 'x')]);
    put(STATE, { 'user.json': '{"seen":2}' });
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(got.err).toContain(
      `refused: ${join('carol', 'memory', 'git', 'vaults', 'x', 'repo.git')} was not made by a copy of split-git`
    );
    expect(existsSync(repoOf('carol', 'x'))).toBe(true);
    // The refusal comes before the first write: the state repo is as it was.
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(s.state);
  });

  it('refuses a repo that lacks a ref which the ledger names and the old repo still has', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The service or a hand removes a branch after the cut. The old repo still has it.
    git([
      '--git-dir',
      repoOf('alice', 'notes'),
      'update-ref',
      '-d',
      'refs/conflicts/notes/1700000000000',
    ]);
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(got.err).toContain(
      `refused: ${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')} no longer holds refs/conflicts/notes/1700000000000, which the last copy wrote`
    );
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(s.head);
  });

  it('names the refusal: the cut is done, or another hand wrote there', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    git(['--git-dir', repoOf('alice', 'notes'), 'update-ref', 'refs/heads/main', s.conflict]);
    // The old repo has a new state: the copy would write it, but the check comes first.
    put(STATE, { 'user.json': '{"seen":2}' });
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(shaOf(stateOf('alice'), 'refs/heads/main')).toBe(s.state);
    expect(got.err).toContain(
      `refused: refs/heads/main of ${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')} holds ${s.conflict.slice(0, 12)}, which no copy of split-git wrote`
    );
  });

  it('looks again right before the write of a repo: a ref written in between refuses the run', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The old repo moves, so the copy writes the state repo again: its fetch is the first fetch of the run.
    put(STATE, { 'user.json': '{"seen":2}' });
    // The extension writes a branch into the notes repo while the copy runs, after the check of the run.
    hooks.afterFetch.push(() =>
      git(['--git-dir', repoOf('alice', 'notes'), 'update-ref', 'refs/heads/extra', s.conflict])
    );
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(got.err).toContain(
      `refused: refs/heads/extra of ${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')} holds ${s.conflict.slice(0, 12)}, which no copy of split-git wrote`
    );
    // The ref that appeared stays, and nothing of the notes repo was written.
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/extra')).toBe(s.conflict);
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(s.head);
  });

  it('refuses a ledger that is not a list of ref values, and names the repo', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    const file = join(repoOf('alice', 'notes'), 'split-git.json');
    // A cut file, null, an array, and a value that is not a sha.
    for (const bad of ['{"refs/heads/mai', 'null', '[]', '{"refs/heads/main":"x"}']) {
      writeFileSync(file, bad);
      const got = await split('--copy');
      expect([got.code, got.err]).toMatchObject([
        1,
        expect.stringContaining(
          `refused: ${repoOf('alice', 'notes')}: split-git.json is not a ledger`
        ),
      ]);
    }
    // A folder in the place of the file is not a missing ledger.
    rmSync(file);
    mkdirSync(file);
    const folder = await split('--copy');
    expect([folder.code, folder.err]).toMatchObject([
      1,
      expect.stringContaining(
        `refused: ${repoOf('alice', 'notes')}: split-git.json is not a ledger`
      ),
    ]);
  });

  it('looks again right before the removal of a repo: a ref written in between refuses the run', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The old repo moves on, so the state repo is written again: its fetch is the first fetch of the run.
    // The vault of bob is gone there, so its repo goes after that write.
    put(STATE, { 'user.json': '{"seen":2}' });
    git(['--git-dir', old, 'update-ref', '-d', `${BOB}/heads/main`]);
    hooks.afterFetch.push(() =>
      git(['--git-dir', repoOf('bob', 'main'), 'update-ref', 'refs/heads/late', s.bob])
    );
    const got = await split('--copy');
    expect(got.code).toBe(1);
    expect(got.err).toContain(
      `refused: refs/heads/late of ${join('bob', 'memory', 'git', 'vaults', 'main', 'repo.git')} holds ${s.bob.slice(0, 12)}, which no copy of split-git wrote`
    );
    // The ref that appeared stays, and the folder of the repo too.
    expect(shaOf(repoOf('bob', 'main'), 'refs/heads/late')).toBe(s.bob);
    expect(existsSync(join(data, 'bob', 'memory', 'git', 'vaults', 'main'))).toBe(true);
  });

  it('refuses a link in the place of a folder on the way to a repo, and writes nothing', async () => {
    seed();
    // The folder of a user is a link to a folder outside the data folder.
    mkdirSync(join(root, 'outside'));
    mkdirSync(data);
    symlinkSync(join(root, 'outside'), join(data, 'alice'));
    const got = await split('--copy');
    expect([got.code, got.err, got.out]).toMatchObject([
      1,
      expect.stringContaining(`refused: ${join(data, 'alice')} is a symbolic link`),
      '',
    ]);
    expect(existsSync(join(root, 'outside', 'memory'))).toBe(false);
  });

  it('counts a ref with a refused name that comes during the copy as a difference', async () => {
    seed();
    // The first fetch of the run is the one of the state repo. A ref with a name that the kit refuses comes
    // after it, so the plan of the run does not hold it.
    hooks.afterFetch.push(() =>
      put('refs/vaults/alice/bad.name/heads/main', { 'note.md': 'a vault with a dot\n' })
    );
    const got = await split('--copy');
    expect([got.code, got.json()]).toMatchObject([
      1,
      {
        differences: 1,
        different: [
          'refs/vaults/alice/bad.name/heads/main: vault bad.name is not a repo name of the kit',
        ],
      },
    ]);
  });

  it('writes nothing with a name that the kit refuses, and the count in the text has its plural', async () => {
    seed();
    // One refused ref, then two: the text of the refusal counts them.
    for (const [ref, text] of [
      ['refs/vaults/alice/bad.name/heads/main', '1 ref with'],
      ['refs/users/_bad/state', '2 refs with'],
    ] as const) {
      put(ref, { 'user.json': '{"seen":1}' });
      const got = await split('--copy');
      expect([got.code, got.err, existsSync(data)]).toMatchObject([
        1,
        expect.stringContaining(`${text} a name that the kit refuses`),
        false,
      ]);
    }
  });

  it('writes nothing with a target over a limit of the kit', async () => {
    const { head } = seed();
    const add = (_: unknown, i: number) => `create refs/vaults/a/b/heads/r${i} ${head}\n`;
    const adds = Array.from({ length: 1001 }, add).join('');
    git(['--git-dir', old, 'update-ref', '--stdin'], root, adds);
    const got = await split('--copy');
    expect([got.code, got.err, existsSync(data)]).toMatchObject([
      1,
      expect.stringContaining('1 target over a limit of the kit'),
      false,
    ]);
  });

  it('names the refs that are not as the old repo has them', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The old repo changes after the copy: the plan of now and the data folder disagree.
    const head = put(`${ALICE}/heads/main`, { 'note.md': 'later\n' });
    const now = git(['--git-dir', old, 'for-each-ref', '--format=%(objectname) %(refname)'])
      .trim()
      .split('\n');
    expect(await differencesOf(planOf(data, 'memory', now), data, 'memory', plainIo())).toEqual({
      different: [
        `alice/memory/git/vaults/notes/repo.git refs/heads/main: ${s.head.slice(0, 12)}, the old repo has ${head.slice(0, 12)}`,
      ],
      stale: [],
    });
  });

  it('removes a ref that the old repo no longer has, and the ledger says what is left', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    git(['--git-dir', old, 'update-ref', '-d', `${ALICE}/heads/main`]);
    const got = await split('--copy');
    expect(got.code).toBe(0);
    const notes = repoOf('alice', 'notes');
    expect(git(['--git-dir', notes, 'for-each-ref', '--format=%(refname)'])).not.toContain(
      'refs/heads/main'
    );
    expect(shaOf(notes, 'refs/conflicts/notes/1700000000000')).toBe(s.conflict);
    expect(JSON.parse(readFileSync(join(notes, 'split-git.json'), 'utf8'))).toEqual({
      'refs/conflicts/notes/1700000000000': s.conflict,
    });
    expect(got.json()).toMatchObject({ copies: 1, differences: 0 });
  });

  it('a skipped repo gets its ledger back when it is gone or holds something else', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    const file = join(repoOf('alice', 'notes'), 'split-git.json');
    const want = {
      'refs/heads/main': s.head,
      'refs/conflicts/notes/1700000000000': s.conflict,
    };
    rmSync(file);
    expect((await split('--copy')).code).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(want);
    // The copy can also die during the write: a ledger of another value is corrected on a skip too.
    writeFileSync(file, `${JSON.stringify({ 'refs/heads/main': 'd'.repeat(40) })}\n`);
    const got = await split('--copy');
    expect(got.code).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(want);
    expect(got.json()).toMatchObject({ copies: 0, differences: 0, removed: 0 });
  });

  it('ends with exit 1 when the old repo changes after the first fetch of the run', async () => {
    const s = seed();
    hooks.afterFetch.push(() => put(STATE, { 'user.json': '{"seen":9}' }));
    const got = await split('--copy');
    expect(got.code).toBe(1);
    const state = shaOf(old, STATE);
    expect(got.json()).toMatchObject({
      copies: 3,
      differences: 1,
      different: [
        `alice/memory/git/state/repo.git refs/heads/main: ${s.state.slice(0, 12)}, the old repo has ${state.slice(0, 12)}`,
      ],
    });
    expect(got.err).toContain('differences: the old repo changed during the copy');
  });

  it('the ledger holds the value that the fetch brought when the old repo moved early', async () => {
    const s = seed();
    hooks.afterList.push(() => put(`${ALICE}/heads/main`, { 'note.md': 'alice notes, early\n' }));
    const got = await split('--copy');
    expect(got.code).toBe(0);
    expect(
      JSON.parse(readFileSync(join(repoOf('alice', 'notes'), 'split-git.json'), 'utf8'))
    ).toEqual({
      'refs/heads/main': shaOf(old, `${ALICE}/heads/main`),
      'refs/conflicts/notes/1700000000000': s.conflict,
    });
    expect(got.json()).toMatchObject({ copies: 3, differences: 0 });
  });

  it('needs one mode, a bare repo, an extension id of the kit, and an old repo outside the data folder', async () => {
    seed();
    const one = (args: string[]) => run(['split-git', ...args]);
    for (const [args, text] of [
      [['--from', old, '--ext', 'memory'], 'give one of --dry-run, --copy or --back-sync'],
      [['--ext', 'memory', '--dry-run'], '--from <the bare repo of the old store> is needed'],
      [['--from', join(root, 'nowhere'), '--ext', 'memory', '--dry-run'], 'is not a bare repo'],
      [['--from', old, '--dry-run'], '--ext <the id of the extension> is needed'],
      // The rule of the kit for an extension id: no dot, no capital, no underscore, 32 at most, and no
      // name that the platform owns.
      [
        ['--from', old, '--ext', 'bad.name', '--dry-run'],
        'the extension id is not an id of the kit',
      ],
      [['--from', old, '--ext', 'Memory', '--dry-run'], 'the extension id is not an id of the kit'],
      [['--from', old, '--ext', 'a_b', '--dry-run'], 'the extension id is not an id of the kit'],
      [
        ['--from', old, '--ext', 'a'.repeat(33), '--dry-run'],
        'the extension id is not an id of the kit',
      ],
      [['--from', old, '--ext', 'shell', '--dry-run'], 'the extension id is not an id of the kit'],
      [['--from', data, '--ext', 'memory', '--dry-run'], 'the old repo is inside the data folder'],
      // A folder of the data folder whose name starts with two dots is inside it.
      [
        ['--from', join(data, '..old.git'), '--ext', 'memory', '--dry-run'],
        'the old repo is inside the data folder',
      ],
    ] as const) {
      mkdirSync(data, { recursive: true });
      // The folder is there, so its real path is inside the data folder on each system, link or no link.
      mkdirSync(join(data, '..old.git'), { recursive: true });
      const got = await one([...args]);
      expect([got.code, got.err.includes(text), got.out]).toEqual([1, true, '']);
    }
  });
});

describe('ops split-git --back-sync', () => {
  it('after a copy and a cut: the dry run pushes nothing, the run brings each new ref back, and a second run pushes none', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // After the cut the extension writes to the new repos, and a hand makes a vault with no ledger.
    const [state2, head2] = [
      move(stateOf('alice'), 'refs/heads/main', { 'user.json': '{"seen":2}' }),
      move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'alice notes, new\n' }),
    ];
    const extra = move(repoOf('alice', 'notes'), 'refs/heads/extra', { 'note.md': 'extra\n' });
    mkdirSync(join(data, 'carol', 'memory', 'git', 'vaults', 'x'), { recursive: true });
    git(['init', '-q', '--bare', repoOf('carol', 'x')]);
    const hand = move(repoOf('carol', 'x'), 'refs/heads/main', { 'note.md': 'carol\n' });
    const ledger = readFileSync(join(repoOf('alice', 'notes'), 'split-git.json'), 'utf8');
    const before = git(['--git-dir', old, 'for-each-ref']);
    const dry = await split('--back-sync', '--dry-run');
    expect(dry.code).toBe(0);
    expect(dry.json()).toMatchObject({
      users: 3,
      vaults: 3,
      heads: 4,
      conflicts: 1,
      state: 1,
      same: 2,
      pushed: 4,
      kept: 0,
      leftOut: 0,
      dryRun: true,
      refused: [],
    });
    expect(dry.err).toBe(
      'back-sync (dry run): 4 refs to push, 2 the same, 0 kept in the old repo\n'
    );
    expect(git(['--git-dir', old, 'for-each-ref'])).toBe(before);
    const got = await split('--back-sync');
    expect(got.code).toBe(0);
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(head2);
    expect(shaOf(old, `${ALICE}/heads/extra`)).toBe(extra);
    expect(shaOf(old, `${ALICE}/conflicts/notes/1700000000000`)).toBe(s.conflict);
    expect(shaOf(old, STATE)).toBe(state2);
    expect(shaOf(old, `${BOB}/heads/main`)).toBe(s.bob);
    expect(shaOf(old, 'refs/vaults/carol/x/heads/main')).toBe(hand);
    expect(got.json()).toMatchObject({ pushed: 4, same: 2, kept: 0, dryRun: false });
    expect(got.err).toContain(
      `pushed ${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')}: 2 refs to the old repo`
    );
    expect(got.err.endsWith('back-sync: 4 refs pushed, 2 the same, 0 kept in the old repo\n')).toBe(
      true
    );
    // The repos of the split are as they were: the back-sync reads them and writes the old repo only.
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(head2);
    expect(readFileSync(join(repoOf('alice', 'notes'), 'split-git.json'), 'utf8')).toBe(ledger);
    const again = await split('--back-sync');
    expect(again.code).toBe(0);
    expect(again.json()).toMatchObject({ pushed: 0, same: 6, kept: 0, dryRun: false });
    expect(again.err.includes('refs to the old repo')).toBe(false);
  });

  it('refuses a move when the old repo moved after the copy: the cut is not done, and nothing is pushed', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The old repo moves: the cut is not done.
    const later = put(`${ALICE}/heads/main`, { 'note.md': 'the old repo moved on\n' });
    const why =
      `${ALICE}/heads/main holds ${later.slice(0, 12)} in the old repo, and the last copy did not ` +
      `write that value to ${join('alice', 'memory', 'git', 'vaults', 'notes', 'repo.git')}: the cut is not done, or another hand wrote there`;
    const dry = await split('--back-sync', '--dry-run');
    expect(dry.code).toBe(1);
    expect(dry.json().refused).toEqual([{ ref: `${ALICE}/heads/main`, why }]);
    expect(dry.err).toContain(`refused: 1 move, nothing is pushed: ${why}\n`);
    // The real run gives the same report and pushes nothing.
    const got = await split('--back-sync');
    expect(got.code).toBe(1);
    expect(got.json()).toMatchObject({ ...dry.json(), pushed: 0, dryRun: false });
    expect(got.err).toContain(`refused: 1 move, nothing is pushed: ${why}\n`);
    expect(got.err.endsWith('back-sync: 0 refs pushed, 3 the same, 0 kept in the old repo\n')).toBe(
      true
    );
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(later);
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(s.head);
  });

  it('a push that git refuses stops the command: the pushes that went stay, a second run pushes the rest', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    const state2 = move(stateOf('alice'), 'refs/heads/main', { 'user.json': '{"seen":2}' });
    const head2 = move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'new\n' });
    // The state repo goes first, then the named repo. A lock file on the old ref of the named repo refuses
    // that push, as a git that stopped leaves one.
    const lock = join(old, `${ALICE}/heads/main.lock`);
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, '');
    const got = await split('--back-sync');
    expect([got.code, got.json().pushed, got.json().refused]).toEqual([1, 1, []]);
    expect(shaOf(old, STATE)).toBe(state2);
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(s.head);
    expect(shaOf(repoOf('alice', 'notes'), 'refs/heads/main')).toBe(head2);
    expect(got.err).toContain(`git failed on ${repoOf('alice', 'notes')}: `);
    expect(got.err.endsWith('back-sync: 1 refs pushed, 2 the same, 0 kept in the old repo\n')).toBe(
      true
    );
    rmSync(lock);
    const again = await split('--back-sync');
    expect([again.code, again.json().pushed, again.json().same]).toEqual([0, 1, 3]);
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(head2);
  });

  it('an old ref whose branch went after the cut is kept, is named under keptRefs, and stays in the old repo', async () => {
    seed();
    const gone = put(`${ALICE}/heads/gone`, { 'note.md': 'a branch that goes\n' });
    expect((await split('--copy')).code).toBe(0);
    // The branch goes in the new repo after the cut; the old repo still has it.
    git(['--git-dir', repoOf('alice', 'notes'), 'update-ref', '-d', 'refs/heads/gone']);
    const got = await split('--back-sync');
    expect(got.code).toBe(0);
    expect(got.json()).toMatchObject({
      kept: 1,
      keptRefs: [`${ALICE}/heads/gone`],
      pushed: 0,
      same: 4,
    });
    expect(shaOf(old, `${ALICE}/heads/gone`)).toBe(gone);
    expect(got.err.endsWith('back-sync: 0 refs pushed, 4 the same, 1 kept in the old repo\n')).toBe(
      true
    );
  });

  it('a ref of a repo of the split with no place in the old layout is left out and is not pushed', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // A second branch in the state repo, as a hand would leave there.
    move(stateOf('alice'), 'refs/heads/other', { 'user.json': '{"seen":9}' });
    const got = await split('--back-sync');
    expect(got.code).toBe(0);
    expect(got.json()).toMatchObject({
      leftOut: 1,
      leftOutRefs: ['refs/heads/other'],
      pushed: 0,
      same: 4,
    });
    expect(git(['--git-dir', old, 'for-each-ref', '--format=%(refname)'])).not.toContain(
      'refs/heads/other'
    );
  });

  it('gives one mode, runs with --dry-run, and no mode or both modes is refused with its text', async () => {
    seed();
    const both = await split('--copy', '--back-sync');
    expect([
      both.code,
      both.out,
      both.err.includes('refused: give --copy or --back-sync, not both'),
    ]).toEqual([1, '', true]);
    const none = await split();
    expect([
      none.code,
      none.out,
      none.err.includes('refused: give one of --dry-run, --copy or --back-sync'),
    ]).toEqual([1, '', true]);
    expect((await split('--back-sync', '--dry-run')).code).toBe(0);
  });

  it('refuses a move of a repo without a ledger when the old repo holds another value: the repo proves nothing', async () => {
    const s = seed();
    expect((await split('--copy')).code).toBe(0);
    // The file of the ledger is gone, as after an export and a snapshot.
    rmSync(join(repoOf('alice', 'notes'), 'split-git.json'));
    move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'new\n' });
    const dry = await split('--back-sync', '--dry-run');
    expect([dry.code, dry.json().pushed, dry.json().refused.map((r) => r.ref)]).toEqual([
      1,
      0,
      [`${ALICE}/heads/main`],
    ]);
    const got = await split('--back-sync');
    expect([got.code, got.json().pushed]).toEqual([1, 0]);
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(s.head);
  });

  it('a write in the old repo after the read refuses the push: each move goes with a lease on the value read', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'new\n' });
    // A hand writes in the old repo between the read and the push.
    const late: string[] = [];
    hooks.beforePush.push(() =>
      late.push(put(`${ALICE}/heads/main`, { 'note.md': 'after the read\n' }))
    );
    const got = await split('--back-sync');
    expect([got.code, got.json().pushed, late.length]).toEqual([1, 0, 1]);
    expect(shaOf(old, `${ALICE}/heads/main`)).toBe(late[0]);
    expect(got.err).toContain('git failed on');
  });

  it('a ref that the old repo lacks has a lease on no value: a hand that makes it after the read refuses the push', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // A new branch in a repo of the split, made after the copy: the old repo has no ref for it.
    const made = move(repoOf('alice', 'notes'), 'refs/heads/late', {
      'note.md': 'made in the split\n',
    });
    const late: string[] = [];
    hooks.beforePush.push(() =>
      late.push(put(`${ALICE}/heads/late`, { 'note.md': 'after the read\n' }))
    );
    const got = await split('--back-sync');
    expect([got.code, got.json().pushed, late.length]).toEqual([1, 0, 1]);
    // The old repo keeps the write that came late.
    expect(shaOf(old, `${ALICE}/heads/late`)).toBe(late[0]);
    expect(made).not.toBe(late[0]);
    expect(got.err).toContain('git failed on');
  });

  it('refuses a link on the way to a repo of the split before the first push, as the copy does', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // The git folder of alice is a link to the git folder of bob: the repos of bob are listed under
    // the name of alice.
    rmSync(join(data, 'alice', 'memory', 'git'), { recursive: true, force: true });
    symlinkSync(join(data, 'bob', 'memory', 'git'), join(data, 'alice', 'memory', 'git'));
    const got = await split('--back-sync');
    expect([got.code, got.out]).toEqual([1, '']);
    expect(got.err).toContain(
      `refused: ${join(data, 'alice', 'memory', 'git')} is a symbolic link`
    );
    // The refusal came before the first push: no call of git pushes.
    expect(hooks.calls.filter((cmd) => cmd.includes('push'))).toEqual([]);
  });

  it('refuses a link in the place of the folder of a named repo: that repo is not left out in silence', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // The vault folder of alice is a link to a folder outside the data folder. The listing took a real folder
    // there, so the back-sync pushed nothing of that repo and said nothing.
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    const vault = join(data, 'alice', 'memory', 'git', 'vaults', 'notes');
    rmSync(vault, { recursive: true, force: true });
    symlinkSync(elsewhere, vault);
    const dry = await split('--back-sync', '--dry-run');
    expect([dry.code, dry.out]).toEqual([1, '']);
    expect(dry.err).toContain(`refused: ${vault} is a symbolic link`);
    const got = await split('--back-sync');
    expect([got.code, got.out]).toEqual([1, '']);
    expect(got.err).toContain(`refused: ${vault} is a symbolic link`);
    expect(hooks.calls.filter((cmd) => cmd.includes('push'))).toEqual([]);
  });

  it('refuses a link in the place of the folder of a user, as the copy does', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    rmSync(join(data, 'bob'), { recursive: true, force: true });
    symlinkSync(elsewhere, join(data, 'bob'));
    const got = await split('--back-sync');
    expect([got.code, got.out]).toEqual([1, '']);
    expect(got.err).toContain(`refused: ${join(data, 'bob')} is a symbolic link`);
    expect(hooks.calls.filter((cmd) => cmd.includes('push'))).toEqual([]);
  });

  it('refuses a repo of the split that is itself a link, by its check of each repo', async () => {
    seed();
    expect((await split('--copy')).code).toBe(0);
    // The state repo of bob is a link to the state repo of alice. The listing follows a link at repo.git and
    // takes it for the repo of bob: only the check of each repo of the split refuses it.
    const link = stateOf('bob');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(stateOf('alice'), link);
    for (const flags of [['--back-sync', '--dry-run'], ['--back-sync']]) {
      const got = await split(...flags);
      expect([got.code, got.out]).toEqual([1, '']);
      expect(got.err).toContain(`refused: ${link} is a symbolic link`);
    }
    expect(hooks.calls.filter((cmd) => cmd.includes('push'))).toEqual([]);
  });
});

describe('ops split-git --back-sync and the owner of the old repo', () => {
  it('marks the old repo as safe for receive-pack, by its exact path, quoted for the shell of git', async () => {
    // A path with a space, a quote and a command substitution: a push that builds a shell string badly fails.
    old = join(root, "o ld's $(touch hit).git");
    git(['init', '-q', '--bare', old]);
    seed();
    expect((await split('--copy')).code).toBe(0);
    move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'new\n' });
    const got = await split('--back-sync');
    expect(got.code).toBe(0);
    expect(existsSync(join(root, 'hit'))).toBe(false);
    const push = hooks.calls.find((cmd) => cmd.includes('push')) ?? [];
    const real = realpathSync(old);
    const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    expect(push).toContain(`--receive-pack=git -c ${quote(`safe.directory=${real}`)} receive-pack`);
    // Only the two exact paths of the push are named, never a wildcard.
    expect(push.filter((arg) => arg.includes('safe.directory=')).length).toBe(2);
    expect(push.some((arg) => arg.includes('safe.directory=*'))).toBe(false);
    expect(git(['--git-dir', old, 'rev-parse', `${ALICE}/heads/main`]).trim()).toBe(
      shaOf(repoOf('alice', 'notes'), 'refs/heads/main')
    );
  });
});

describe('ops split-git and the owner of a repo', () => {
  it('marks each repo that it reads or writes as safe for git, with its real path and nothing else', async () => {
    seed();
    expect((await split('--dry-run')).code).toBe(0);
    expect((await split('--copy')).code).toBe(0);
    // The second copy removes refs: one of a repo that the old repo still feeds, and each ref of a state
    // repo that it no longer feeds. The two calls that remove a ref are among the calls. Each repo stays,
    // so its real path can be read at the check.
    for (const ref of [STATE, `${ALICE}/conflicts/notes/1700000000000`])
      git(['--git-dir', old, 'update-ref', '-d', ref]);
    expect((await split('--copy')).code).toBe(0);
    move(repoOf('alice', 'notes'), 'refs/heads/main', { 'note.md': 'new\n' });
    expect((await split('--back-sync')).code).toBe(0);
    const on = hooks.calls.filter((cmd) => cmd.includes('-C'));
    const words = on.map((cmd) => cmd.join(' '));
    expect(words.some((cmd) => cmd.includes(' update-ref -d '))).toBe(true);
    expect(words.some((cmd) => cmd.includes(' fetch '))).toBe(true);
    expect(words.some((cmd) => cmd.includes(' push '))).toBe(true);
    for (const cmd of on) {
      const entries = cmd.filter((arg) => arg.startsWith('safe.directory='));
      const repo = realpathSync(cmd[cmd.indexOf('-C') + 1] ?? '');
      expect(entries).toEqual([`safe.directory=${repo}`]);
    }
  });
});
