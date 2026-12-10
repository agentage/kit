import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AuditRecord } from './audit.js';
import { DEFAULT_REPO, gitHome, namedRepo, namedRepos } from './git-repo.js';
import { createGitSlots } from './git-slots.js';
import { KEYS } from './test-support/fixture.js';
import { auth, git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

// A quota that two repos of 100 KiB fit in and a third does not.
const QUOTA = 256 * 1024;
const records: AuditRecord[] = [];
let s: Awaited<ReturnType<typeof sqlServer>>;
const url = (repo: string) => `${s.server.url}/v1/git/files/${repo}/repo.git`;
const own = () => `${s.server.url}/v1/git/files/repo.git`;
const homeOf = (sub: string) => gitHome(s.dataDir, { sub, ext: 'notes', name: 'files' });
const repoOf = (sub: string, repo: string) => namedRepo(homeOf(sub), repo);
// [status, error code]: the info/refs of a repo, as a user or through the admin door for `target`.
const get = async (repo: string, token: string, service = 'git-upload-pack', target?: string) => {
  const at = repo ? `/v1/git/files/${repo}/repo.git` : '/v1/git/files/repo.git';
  const res = await s.server.fetch(`${at}/info/refs?service=${service}`, {
    headers: {
      'x-agentage-service': KEYS.notes.service,
      authorization: token,
      ...(target && { 'x-agentage-admin-reason': 'ticket 9', 'x-agentage-admin-user': target }),
    },
  });
  const text = await res.text();
  const code = res.ok ? '' : (JSON.parse(text) as { error: { code: string } }).error.code;
  return [res.status, code];
};

beforeAll(async () => {
  s = await sqlServer({
    config: (c) => ({ ...c, git: { ...c.git, repoBytes: QUOTA } }),
    audit: { write: async (r) => void records.push(r) },
  });
});
afterAll(async () => s.close());

describe('the named repos of a git database', () => {
  it('a push makes one and a fetch reads it; an admin call names the repo in its record', async () => {
    const a = auth(await as('user-n'));
    const work = await workTree(1);
    expect((await git(work, [...a, 'push', '-q', url('vault-1'), 'main'])).code).toBe(0);
    expect(await head(repoOf('user-n', 'vault-1'))).toBe(await head(work));
    const clone = mkdtempSync(join(tmpdir(), 'git-named-'));
    expect((await git(clone, [...a, 'clone', '-q', url('vault-1'), '.'])).code).toBe(0);
    expect(await head(clone)).toBe(await head(work));
    // The repo of the database itself is not made by a push to a named one.
    expect(await get('', await as('user-n'))).toEqual([404, 'NO_REPO']);
    expect(existsSync(join(homeOf('user-n'), DEFAULT_REPO))).toBe(false);
    records.length = 0;
    expect(await get('vault-1', await as('admin-1', 'admin'), 'git-upload-pack', 'user-n')).toEqual(
      [200, '']
    );
    expect(records.map((r) => [r.op, r.route, r.targetUser])).toEqual([
      ['git-upload-pack', 'GET /v1/git/files/vault-1/repo.git/info/refs', 'user-n'],
    ]);
  });

  it('two repos share no object, and the same name under another user is another repo', async () => {
    const [a, b] = [auth(await as('user-o')), auth(await as('user-p'))];
    const [one, two] = [await workTree(1), await workTree(1)];
    const [sha1, sha2] = [await head(one), await head(two)];
    expect((await git(one, [...a, 'push', '-q', url('work'), 'main'])).code).toBe(0);
    expect((await git(two, [...a, 'push', '-q', url('notes'), 'main'])).code).toBe(0);
    expect((await git(two, [...b, 'push', '-q', url('notes'), 'main'])).code).toBe(0);
    expect(await namedRepos(homeOf('user-o'))).toEqual(['notes', 'work']);
    expect(await namedRepos(homeOf('user-p'))).toEqual(['notes']);
    for (const [sub, repo, sha] of [
      ['user-o', 'work', sha1],
      ['user-o', 'notes', sha2],
      ['user-p', 'notes', sha2],
    ] as const)
      expect(await head(repoOf(sub, repo))).toBe(sha);
    expect((await git(repoOf('user-o', 'work'), ['cat-file', '-e', sha2])).code).not.toBe(0);
    expect((await git(repoOf('user-p', 'notes'), ['cat-file', '-e', sha1])).code).not.toBe(0);
  });

  it('the quota is that of the database: its repos share it', async () => {
    const a = auth(await as('user-q'));
    const first = await workTree(1, 100 * 1024);
    for (const [repo, tree] of [
      ['one', first],
      ['two', await workTree(1, 100 * 1024)],
    ] as const) {
      expect((await git(tree, [...a, 'push', '-q', url(repo), 'main'])).code).toBe(0);
    }
    const work = await workTree(1, 100 * 1024);
    const push = await git(work, [...a, 'push', url('three'), 'main']);
    expect(push.code).not.toBe(0);
    expect(push.err).toMatch(/maximum allowed size/);
    expect((await git(repoOf('user-q', 'three'), ['for-each-ref'])).out).toBe('');
    expect(await head(repoOf('user-q', 'one'))).toBe(await head(first));
  });

  it('a repo name that is not a plain folder name is refused with no record', async () => {
    const [user, boss] = [await as('user-r'), await as('admin-1', 'admin')];
    records.length = 0;
    for (const repo of ['a%2Fb', 'a.b', '-a', '_a', 'a%20b', 'a'.repeat(65)]) {
      for (const service of ['git-upload-pack', 'git-receive-pack']) {
        expect(await get(repo, user, service)).toEqual([400, 'BAD_NAME']);
        expect(await get(repo, boss, service, 'user-r')).toEqual([400, 'BAD_NAME']);
      }
    }
    expect(records).toEqual([]);
    expect(existsSync(homeOf('user-r'))).toBe(false);
  });

  it('at most 1000: the next repo is refused and not made; a repo that is there and the repo of the database still take a push', async () => {
    const a = auth(await as('user-s'));
    for (let i = 0; i < 999; i++)
      mkdirSync(join(homeOf('user-s'), `r${i}`, DEFAULT_REPO), { recursive: true });
    const work = await workTree(2);
    expect((await git(work, [...a, 'push', '-q', url('vault-a'), 'main'])).code).toBe(0);
    const push = await git(work, [...a, 'push', url('vault-b'), 'main']);
    expect(push.code).not.toBe(0);
    expect(push.err).toMatch(/413/);
    expect(existsSync(join(homeOf('user-s'), 'vault-b'))).toBe(false);
    await git(work, ['commit', '-q', '--allow-empty', '-m', 'more']);
    expect((await git(work, [...a, 'push', '-q', url('vault-a'), 'main'])).code).toBe(0);
    expect(await head(repoOf('user-s', 'vault-a'))).toBe(await head(work));
    expect((await git(work, [...a, 'push', '-q', own(), 'main'])).code).toBe(0);
    expect(await head(join(homeOf('user-s'), DEFAULT_REPO))).toBe(await head(work));
  });

  it('a push that the lock refuses gives its process slot back', async () => {
    const slots = createGitSlots(1, 1);
    const one = await sqlServer({ git: { slots } });
    const token = await as('user-u');
    const headers = { 'x-agentage-service': KEYS.notes.service, authorization: token };
    const path = '/v1/git/files/repo.git/info/refs?service=git-receive-pack';
    const free = slots.lock(gitHome(one.dataDir, { sub: 'user-u', ext: 'notes', name: 'files' }));
    for (let i = 0; i < 3; i++) {
      const busy = await one.server.fetch(path, { headers });
      const code = ((await busy.json()) as { error: { code: string; message: string } }).error;
      expect([busy.status, code.code, code.message]).toEqual([
        429,
        'BUSY',
        'another push to this database runs',
      ]);
    }
    free();
    // A leaked slot would make each later git call BUSY: 1 git process at once.
    const work = await workTree(1);
    const push = await git(work, [
      ...auth(token),
      'push',
      '-q',
      `${one.server.url}/v1/git/files/repo.git`,
      'main',
    ]);
    expect([push.code, push.err]).toEqual([0, '']);
    await one.close();
  });

  it('one writer by database: the start of a push to another repo of it is BUSY', async () => {
    const slots = createGitSlots(4, 1);
    const one = await sqlServer({ git: { slots } });
    const path = '/v1/git/files/vault-1/repo.git/info/refs?service=git-receive-pack';
    const headers = {
      'x-agentage-service': KEYS.notes.service,
      authorization: await as('user-t'),
    };
    const free = slots.lock(gitHome(one.dataDir, { sub: 'user-t', ext: 'notes', name: 'files' }));
    const busy = await one.server.fetch(path, { headers });
    expect([busy.status, ((await busy.json()) as { error: { code: string } }).error.code]).toEqual([
      429,
      'BUSY',
    ]);
    free();
    const open = await one.server.fetch(path, { headers });
    expect([open.status, (await open.text()).length > 0]).toEqual([200, true]);
    await one.close();
  });
});
