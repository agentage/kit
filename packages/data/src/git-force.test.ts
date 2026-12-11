import { randomBytes } from 'node:crypto';
import { chmodSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog } from '@agentage/extension/internal';
import { type AuditRecord } from './audit.js';
import { gitRepoPath } from './git-repo.js';
import { DATA_FILE } from './test-support/fixture.js';
import { auth, git, workTree } from './test-support/git-client.js';
import { until } from './test-support/until.js';
import { as, sqlServer } from './test-support/sql-server.js';

// The fixture with a second git database for notes, which admits a push that is not a fast-forward.
const FILE = {
  ...DATA_FILE,
  services: {
    ...DATA_FILE.services,
    notes: {
      ...DATA_FILE.services.notes,
      databases: { ...DATA_FILE.services.notes.databases, state: { type: 'git', force: true } },
    },
  },
};
// A quota that four states of 32 KiB do not fit in, and a push limit under the room that three leave.
const QUOTA = 128 * 1024;
const PUSH = 48 * 1024;
const HOUR = 3_600_000;
const lines: string[] = [];
const records: AuditRecord[] = [];
let s: Awaited<ReturnType<typeof sqlServer>>;
const url = (name: string, repo?: string) =>
  `${s.server.url}/v1/git/${name}${repo ? `/${repo}` : ''}/repo.git`;
const REF = 'refs/heads/main';

// One parentless commit of a new tree: a state with no history behind it, as a client saves one. With a
// blob, the state has random bytes of that size, so no other state shares its largest object.
const state = async (work: string, n: number, blob?: number) => {
  writeFileSync(join(work, 'state.json'), `{"n":${n}}`);
  if (blob) writeFileSync(join(work, 'blob.bin'), randomBytes(blob));
  await git(work, ['add', '.']);
  await git(work, ['commit', '-qm', `s${n}`]);
  return (await git(work, ['commit-tree', 'HEAD^{tree}', '-m', 'state'])).out.trim();
};
const remoteHead = async (work: string, a: string[], at: string) =>
  (await git(work, [...a, 'ls-remote', at, REF])).out.trim().split('\t')[0];
// The save of a state: the push with a lease on the value of the head that the client read.
const save = (work: string, a: string[], at: string, lease: string, sha: string) =>
  git(work, [...a, 'push', `--force-with-lease=${REF}:${lease}`, at, `${sha}:${REF}`]);
// Whether the repo of the user still holds the objects of a state.
const kept = async (repo: string, sha: string) =>
  (await git(repo, ['cat-file', '-e', sha])).code === 0;
// The files under a folder, at any depth.
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
// The bytes of the repo, as the service counts them for the quota.
const bytes = (repo: string) => files(repo).reduce((total, path) => total + statSync(path).size, 0);
// Every file of the object store gets the time of an hour ago: what a sweep counts as old.
const age = (repo: string) => {
  const old = new Date(Date.now() - HOUR);
  for (const path of files(join(repo, 'objects'))) utimesSync(path, old, old);
};

beforeAll(async () => {
  s = await sqlServer({
    file: FILE,
    audit: { write: async (r) => void records.push(r) },
    config: (c) => ({ ...c, git: { ...c.git, repoBytes: QUOTA, pushBytes: PUSH } }),
    log: createLog({ extension: 'data', part: 'api', version: '0.1.0' }, (l) => void lines.push(l)),
  });
});
afterAll(async () => s.close());

describe('a git database with force', () => {
  it('a new state replaces the head when the push holds a lease on the value it read', async () => {
    const a = auth(await as('user-s'));
    const work = await workTree(0);
    const at = url('state');
    let seen = await state(work, 1);
    expect((await git(work, [...a, 'push', at, `${seen}:${REF}`])).code).toBe(0);
    for (const n of [2, 3]) {
      const next = await state(work, n);
      expect((await save(work, a, at, seen, next)).code).toBe(0);
      expect(await remoteHead(work, a, at)).toBe(next);
      // The next save reads this head.
      seen = next;
    }
  });

  it('a lease on a value that moved is refused, and the head stays', async () => {
    const a = auth(await as('user-t'));
    const work = await workTree(0);
    const at = url('state');
    const one = await state(work, 1);
    const two = await state(work, 2);
    const three = await state(work, 3);
    await git(work, [...a, 'push', at, `${one}:${REF}`]);
    // Two saves read the same head, and the second comes late.
    expect((await save(work, a, at, one, two)).code).toBe(0);
    const late = await save(work, a, at, one, three);
    expect(late.code).not.toBe(0);
    expect(late.err).toMatch(/stale info/);
    expect(await remoteHead(work, a, at)).toBe(two);
  });

  it('a forced update of the state is audited with the user, the repo, the ref and the two ids', async () => {
    const a = auth(await as('user-aa'));
    const work = await workTree(0);
    const at = url('state');
    const [one, two] = [await state(work, 1), await state(work, 2)];
    expect((await git(work, [...a, 'push', at, `${one}:${REF}`])).code).toBe(0);
    expect((await save(work, a, at, one, two)).code).toBe(0);
    await until(() => records.some((r) => r.targetUser === 'user-aa'));
    const mine = records.filter((r) => r.targetUser === 'user-aa');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ database: 'state', type: 'git', op: 'force' });
    expect(mine[0]?.route).toBe(`repo.git ${REF} ${one} ${two}`);
  });

  it('a fast-forward push writes no record', async () => {
    const a = auth(await as('user-ab'));
    const work = await workTree(2);
    const at = url('state');
    expect((await git(work, [...a, 'push', at, `HEAD~1:${REF}`])).code).toBe(0);
    expect((await git(work, [...a, 'push', at, `HEAD:${REF}`])).code).toBe(0);
    // One forced update after them ends with its own record: a stray record would be there by then.
    const one = await state(work, 1);
    expect((await git(work, [...a, 'push', '-f', at, `${one}:${REF}`])).code).toBe(0);
    await until(() => records.some((r) => r.targetUser === 'user-ab'));
    const mine = records.filter((r) => r.targetUser === 'user-ab');
    expect(mine).toHaveLength(1);
    expect(mine[0]?.route).toMatch(new RegExp(`^repo\\.git ${REF} \\w{40} ${one}$`));
  });

  it('a forced update through the admin door records the admin, the token and the reason', async () => {
    const admin = auth(await as('admin-2', 'admin'));
    const head = ['x-agentage-admin-reason: ticket 9', 'x-agentage-admin-user: user-ad'];
    const boss = [...admin, ...head.flatMap((h) => ['-c', `http.extraHeader=${h}`])];
    const work = await workTree(0);
    const at = url('state');
    const [one, two] = [await state(work, 1), await state(work, 2)];
    expect((await git(work, [...boss, 'push', at, `${one}:${REF}`])).code).toBe(0);
    expect((await save(work, boss, at, one, two)).code).toBe(0);
    await until(() => records.some((r) => r.op === 'force' && r.targetUser === 'user-ad'));
    const [mine] = records.filter((r) => r.op === 'force' && r.targetUser === 'user-ad');
    expect(mine).toMatchObject({ adminSub: 'admin-2', reason: 'ticket 9' });
    expect(mine?.jti).not.toBe('');
  });

  it('another ref, a named repo and a delete refuse what the state ref admits', async () => {
    const a = auth(await as('user-ac'));
    const work = await workTree(0);
    const [one, two] = [await state(work, 1), await state(work, 2)];
    const other = 'refs/heads/other';
    const push = (at: string, ref: string, sha: string, lease: string) =>
      git(work, [...a, 'push', `--force-with-lease=${ref}:${lease}`, at, `${sha}:${ref}`]);
    const home = url('state');
    expect((await git(work, [...a, 'push', home, `${one}:${REF}`, `${one}:${other}`])).code).toBe(
      0
    );
    expect((await push(home, other, two, one)).code).not.toBe(0);
    expect((await git(work, [...a, 'push', url('state', 'vault'), `${one}:${REF}`])).code).toBe(0);
    expect((await push(url('state', 'vault'), REF, two, one)).code).not.toBe(0);
    // A forced state update in one push with another ref is refused whole.
    const both = [...a, 'push', '-f', home, `${two}:${REF}`, `${two}:${other}`];
    expect((await git(work, both)).code).not.toBe(0);
    expect((await git(work, [...a, 'push', home, `:${REF}`])).code).not.toBe(0);
    for (const at of [home, url('state', 'vault')]) expect(await remoteHead(work, a, at)).toBe(one);
    expect(records.filter((r) => r.targetUser === 'user-ac')).toEqual([]);
  });

  it('a push with force and no lease goes through: the service cannot tell it from a lease', async () => {
    const a = auth(await as('user-w'));
    const work = await workTree(0);
    const at = url('state');
    const one = await state(work, 1);
    const two = await state(work, 2);
    expect((await git(work, [...a, 'push', at, `${one}:${REF}`])).code).toBe(0);
    expect((await git(work, [...a, 'push', '-f', at, `${two}:${REF}`])).code).toBe(0);
    expect(await remoteHead(work, a, at)).toBe(two);
  });
});

describe('what a replaced state leaves behind', () => {
  it('the objects of a replaced state stay for the grace, then the next push removes them', async () => {
    const a = auth(await as('user-x'));
    const work = await workTree(0);
    const at = url('state');
    const repo = gitRepoPath(s.dataDir, { sub: 'user-x', ext: 'notes', name: 'state' });
    const states = [await state(work, 1)];
    expect((await git(work, [...a, 'push', at, `${states[0]}:${REF}`])).code).toBe(0);
    for (const n of [2, 3]) {
      states.push(await state(work, n));
      expect((await save(work, a, at, states.at(-2)!, states.at(-1)!)).code).toBe(0);
    }
    // No state is older than the grace: all three stay, the two that the pushes replaced too.
    for (const sha of states) expect(await kept(repo, sha)).toBe(true);
    await age(repo);
    // The third state was reached until this push, so its objects were written again just before it.
    const four = await state(work, 4);
    expect((await save(work, a, at, states[2]!, four)).code).toBe(0);
    expect(await kept(repo, states[0]!)).toBe(false);
    expect(await kept(repo, states[1]!)).toBe(false);
    expect(await kept(repo, states[2]!)).toBe(true);
    expect(await kept(repo, four)).toBe(true);
  });

  it('many saves in a row keep going under a small quota', async () => {
    const a = auth(await as('user-y'));
    const work = await workTree(0);
    const at = url('state');
    const repo = gitRepoPath(s.dataDir, { sub: 'user-y', ext: 'notes', name: 'state' });
    let seen = await state(work, 0, 32 * 1024);
    expect((await git(work, [...a, 'push', at, `${seen}:${REF}`])).code).toBe(0);
    // The old states stay while the next push fits next to them: three states of 32 KiB are in the repo.
    const saveOne = async (n: number, lease: string) => {
      const next = await state(work, n, 32 * 1024);
      const pushed = await save(work, a, at, lease, next);
      expect(pushed.code, `save ${n}: ${pushed.err}`).toBe(0);
      return next;
    };
    seen = await saveOne(1, seen);
    seen = await saveOne(2, seen);
    expect(bytes(repo)).toBeGreaterThan(3 * 30 * 1024);
    // A fourth no longer fits: it removes the old states first, so the repo holds two again.
    seen = await saveOne(3, seen);
    expect(bytes(repo)).toBeLessThan(3 * 32 * 1024);
    for (let n = 4; n <= 12; n++) seen = await saveOne(n, seen);
    expect(await remoteHead(work, a, at)).toBe(seen);
  });

  it('a sweep that fails is a warning, and the push goes through', async () => {
    const a = auth(await as('user-z'));
    const work = await workTree(0);
    const at = url('state');
    const repo = gitRepoPath(s.dataDir, { sub: 'user-z', ext: 'notes', name: 'state' });
    const one = await state(work, 1);
    const two = await state(work, 2);
    const both = [...a, 'push', at];
    expect((await git(work, [...both, `${one}:${REF}`, `${two}:refs/heads/other`])).code).toBe(0);
    // The sweep cannot write its pack. The next push sends no object: the service holds the state already.
    const packs = join(repo, 'objects', 'pack');
    chmodSync(packs, 0o500);
    lines.length = 0;
    try {
      expect((await save(work, a, at, one, two)).code).toBe(0);
    } finally {
      chmodSync(packs, 0o700);
    }
    expect(await remoteHead(work, a, at)).toBe(two);
    expect(lines.some((line) => line.includes('git sweep failed'))).toBe(true);
  });
});

describe('a git database without force', () => {
  it('refuses the same save, and the head stays', async () => {
    const a = auth(await as('user-u'));
    const work = await workTree(0);
    const at = url('files');
    const one = await state(work, 1);
    const two = await state(work, 2);
    expect((await git(work, [...a, 'push', at, `${one}:${REF}`])).code).toBe(0);
    const refused = await save(work, a, at, one, two);
    expect(refused.code).not.toBe(0);
    expect(await remoteHead(work, a, at)).toBe(one);
  });
});
