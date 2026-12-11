import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATA_FILE } from './test-support/fixture.js';
import { auth, git, workTree } from './test-support/git-client.js';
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
let s: Awaited<ReturnType<typeof sqlServer>>;
const url = (name: string, repo?: string) =>
  `${s.server.url}/v1/git/${name}${repo ? `/${repo}` : ''}/repo.git`;
const REF = 'refs/heads/main';

// One parentless commit of a new tree: a state with no history behind it, as a client saves one.
const state = async (work: string, n: number) => {
  writeFileSync(join(work, 'state.json'), `{"n":${n}}`);
  await git(work, ['add', 'state.json']);
  await git(work, ['commit', '-qm', `s${n}`]);
  return (await git(work, ['commit-tree', 'HEAD^{tree}', '-m', 'state'])).out.trim();
};
const remoteHead = async (work: string, a: string[], at: string) =>
  (await git(work, [...a, 'ls-remote', at, REF])).out.trim().split('\t')[0];
// The save of a state: the push with a lease on the value of the head that the client read.
const save = (work: string, a: string[], at: string, lease: string, sha: string) =>
  git(work, [...a, 'push', `--force-with-lease=${REF}:${lease}`, at, `${sha}:${REF}`]);

beforeAll(async () => (s = await sqlServer({ file: FILE })));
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

  it('a named repo of the database has the same rule', async () => {
    const a = auth(await as('user-v'));
    const work = await workTree(0);
    const at = url('state', 'vault');
    const one = await state(work, 1);
    const two = await state(work, 2);
    expect((await git(work, [...a, 'push', at, `${one}:${REF}`])).code).toBe(0);
    expect((await save(work, a, at, one, two)).code).toBe(0);
    expect(await remoteHead(work, a, at)).toBe(two);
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
