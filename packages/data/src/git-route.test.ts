import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { gitRepoPath } from './git-repo.js';
import { createGitSlots } from './git-slots.js';
import { KEYS } from './test-support/fixture.js';
import { auth, git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

let s: Awaited<ReturnType<typeof sqlServer>>;
const server = (): TestServer => s.server;
const url = (name = 'files') => `${server().url}/v1/git/${name}/repo.git`;
const repoOf = (sub: string) => gitRepoPath(s.dataDir, { sub, ext: 'notes', name: 'files' });
const refs = async (key: string, token: string, name = 'files', service = 'git-upload-pack') => {
  const headers = { 'x-agentage-service': key, authorization: token };
  const res = await server().fetch(`/v1/git/${name}/repo.git/info/refs?service=${service}`, {
    headers,
  });
  const text = await res.text();
  return {
    status: res.status,
    code: res.ok ? '' : (JSON.parse(text) as { error: { code: string } }).error.code,
  };
};

beforeAll(async () => (s = await sqlServer()));
afterAll(async () => s.close());

describe('git smart HTTP, two users on one extension key', () => {
  let shaA = '';

  it('user A pushes (2 MiB, chunked), clones, pushes 40 more commits and fetches them', async () => {
    const a = auth(await as('user-a'));
    const work = await workTree(1, 2 * 2 ** 20);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    const clone = mkdtempSync(join(tmpdir(), 'git-clone-'));
    expect((await git(clone, [...a, 'clone', '-q', url(), '.'])).code).toBe(0);
    for (let i = 0; i < 40; i++) await git(work, ['commit', '-q', '--allow-empty', '-m', `m${i}`]);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    shaA = await head(work);
    for (const v of ['0', '2']) {
      const fetched = await git(clone, [
        ...a,
        '-c',
        `protocol.version=${v}`,
        'fetch',
        '-q',
        url(),
        'main',
      ]);
      expect(fetched.code).toBe(0);
      expect((await git(clone, ['rev-parse', 'FETCH_HEAD'])).out.trim()).toBe(shaA);
    }
  });

  it('user B gets an own empty repo and never an object of A, also by its id', async () => {
    const b = auth(await as('user-b'));
    expect(await refs(KEYS.notes.service, await as('user-b'))).toEqual({
      status: 404,
      code: 'NO_REPO',
    });
    const work = await workTree(1);
    expect((await git(work, [...b, 'push', url(), 'main'])).code).toBe(0);
    for (const v of ['0', '2']) {
      const want = await git(work, [...b, '-c', `protocol.version=${v}`, 'fetch', url(), shaA]);
      expect(want.code).not.toBe(0);
    }
    expect((await git(repoOf('user-b'), ['cat-file', '-e', shaA])).code).not.toBe(0);
    expect((await git(repoOf('user-a'), ['cat-file', '-e', shaA])).code).toBe(0);
    const listed = await git(work, [...b, 'ls-remote', url()]);
    expect(listed.out).not.toContain(shaA);
  });
});

describe('git identities and names', () => {
  it('a read token fetches but never pushes', async () => {
    const read = await as('user-a', 'read');
    expect((await refs(KEYS.notes.service, read)).status).toBe(200);
    expect(await refs(KEYS.notes.service, read, 'files', 'git-receive-pack')).toMatchObject({
      status: 403,
    });
    const work = await workTree(1);
    const push = await git(work, [...auth(read), 'push', url(), 'main:other']);
    expect(push.code).not.toBe(0);
  });

  it('another extension key reaches no notes repo', async () => {
    expect((await refs(KEYS.tasks.service, await as('user-a'))).status).toBe(403);
    const tasks = await as('user-a', 'write', 'tasks');
    expect(await refs(KEYS.tasks.service, tasks)).toEqual({ status: 404, code: 'UNDECLARED' });
  });

  it('a name that is not an own user git database is refused', async () => {
    const token = await as('user-a');
    for (const name of ['lite', 'gglob', 'notes.files', '..', '%2e%2e', 'files%2F..', 'Files'])
      expect((await refs(KEYS.notes.service, token, name)).status).toBe(404);
    expect((await refs(KEYS.notes.service, token, 'files', 'git-x')).status).toBe(400);
    expect((await server().fetch('/v1/git/files/repo.git/HEAD')).status).toBe(404);
  });

  it('no key is 401 before any git process: no repo is made', async () => {
    const res = await server().fetch(`/v1/git/files/repo.git/info/refs?service=git-receive-pack`, {
      headers: { authorization: await as('user-c') },
    });
    expect(res.status).toBe(401);
    expect(existsSync(repoOf('user-c'))).toBe(false);
  });
});

describe('git process cap', () => {
  it('a full cap is BUSY', async () => {
    const slots = createGitSlots(1, 2);
    const one = await sqlServer({ git: { slots } });
    slots.take('notes');
    const res = await one.server.fetch('/v1/git/files/repo.git/info/refs?service=git-upload-pack', {
      headers: { 'x-agentage-service': KEYS.notes.service, authorization: await as('user-a') },
    });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('BUSY');
    await one.close();
  });
});
