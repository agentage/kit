import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type TestServer } from '@agentage/extension/internal';
import { type AuditRecord } from './audit.js';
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
    // With no token, the name of a global sqlite database is that 404 too, never a 403 of a door.
    expect((await refs(KEYS.notes.service, '', 'glob')).status).toBe(404);
  });

  it('no key is 401 before any git process: no repo is made', async () => {
    const res = await server().fetch(`/v1/git/files/repo.git/info/refs?service=git-receive-pack`, {
      headers: { authorization: await as('user-c') },
    });
    expect(res.status).toBe(401);
    expect(existsSync(repoOf('user-c'))).toBe(false);
  });
});

describe('a user that is being deleted', () => {
  it('gets UNAVAILABLE on git too; another user still reaches the route', async () => {
    const one = await sqlServer();
    await one.deleting.close('user-a');
    const get = (token: string) =>
      one.server.fetch('/v1/git/files/repo.git/info/refs?service=git-upload-pack', {
        headers: { 'x-agentage-service': KEYS.notes.service, authorization: token },
      });
    const got = await get(await as('user-a'));
    expect([got.status, ((await got.json()) as { error: { code: string } }).error.code]).toEqual([
      503,
      'UNAVAILABLE',
    ]);
    // No repo of user-b yet: the route itself still answers.
    expect((await get(await as('user-b'))).status).toBe(404);
    await one.close();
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

describe('the admin door on git', () => {
  const records: AuditRecord[] = [];
  let [d, up] = [{} as Awaited<ReturnType<typeof sqlServer>>, true];
  const own = () => `${d.server.url}/v1/git/files/repo.git`;
  const repoOf = (sub: string) => gitRepoPath(d.dataDir, { sub, ext: 'notes', name: 'files' });
  // The admin client: protocol v0, so that a clone and a push are two requests each.
  const boss = (token: string, user = 'user-b', reason = 'support ticket 7') => [
    ...auth(token),
    '-c',
    `http.extraHeader=x-agentage-admin-reason: ${reason}`,
    '-c',
    `http.extraHeader=x-agentage-admin-user: ${user}`,
    '-c',
    'protocol.version=0',
  ];

  beforeAll(async () => {
    d = await sqlServer({
      audit: {
        write: async (r) => {
          if (!up) throw new Error('audit store down');
          records.push(r);
        },
      },
    });
  });
  beforeEach(() => void ((records.length = 0), (up = true)));
  afterAll(async () => d.close());

  it('fetches the repo of the named user, pushes to it, and writes a record for each request', async () => {
    const user = await as('user-b');
    const work = await workTree(1);
    expect((await git(work, [...auth(user), 'push', '-q', own(), 'main'])).code).toBe(0);
    const shaB = await head(work);
    const admin = boss(await as('admin-1', 'admin'));
    const clone = mkdtempSync(join(tmpdir(), 'git-admin-'));
    expect((await git(clone, [...admin, 'clone', '-q', own(), '.'])).code).toBe(0);
    expect(await head(clone)).toBe(shaB);
    await git(clone, ['commit', '-q', '--allow-empty', '-m', 'by the admin']);
    const shaAdmin = await head(clone);
    expect((await git(clone, [...admin, 'push', '-q', 'origin', 'main'])).code).toBe(0);
    expect(await head(repoOf('user-b'))).toBe(shaAdmin);
    // The user sees the commit of the admin.
    await git(work, [...auth(user), 'fetch', '-q', own(), 'main']);
    expect((await git(work, ['rev-parse', 'FETCH_HEAD'])).out.trim()).toBe(shaAdmin);

    expect(records.map((r) => [r.op, r.route])).toEqual([
      ['git-upload-pack', 'GET /v1/git/files/repo.git/info/refs'],
      ['git-upload-pack', 'POST /v1/git/files/repo.git/git-upload-pack'],
      ['git-receive-pack', 'GET /v1/git/files/repo.git/info/refs'],
      ['git-receive-pack', 'POST /v1/git/files/repo.git/git-receive-pack'],
    ]);
    for (const r of records)
      expect(r).toMatchObject({
        apphost: 'test',
        extension: 'notes',
        database: 'files',
        type: 'git',
        adminSub: 'admin-1',
        targetUser: 'user-b',
        reason: 'support ticket 7',
        jti: expect.stringMatching(/^xt_/),
        agcid: expect.any(String),
      });
    expect(JSON.stringify(records)).not.toMatch(/refs\/heads|by the admin/);
  });

  it('refuses a user token with the door headers, a bad target and for-user, with no record', async () => {
    const bossToken = await as('admin-1', 'admin');
    const key = { 'x-agentage-service': KEYS.notes.service };
    const get = async (headers: Record<string, string>) => {
      const res = await d.server.fetch('/v1/git/files/repo.git/info/refs?service=git-upload-pack', {
        headers,
      });
      const code = ((await res.json()) as { error: { code: string } }).error.code;
      return [res.status, code];
    };
    const [reason, user] = ['x-agentage-admin-reason', 'x-agentage-admin-user'];
    expect(
      await get({ ...key, authorization: await as('user-a'), [reason]: 'r', [user]: 'user-b' })
    ).toEqual([403, 'FORBIDDEN']);
    for (const target of ['_global', '..', 'a/b', 'admin-1'])
      expect(
        (await get({ ...key, authorization: bossToken, [reason]: 'r', [user]: target }))[0]
      ).toBe(403);
    expect((await get({ ...key, authorization: bossToken, [reason]: 'r' }))[0]).toBe(403);
    expect(
      (await get({ ...key, authorization: bossToken, 'x-agentage-for-user': 'user-b' }))[0]
    ).toBe(403);
    expect(records).toEqual([]);
  });

  it('the system door reads the repo of the named user only (another user has none), with no audit record', async () => {
    const forUser = (sub: string, key = KEYS.notes.service) => ({
      'x-agentage-service': key,
      'x-agentage-for-user': sub,
    });
    const refsOf = (headers: Record<string, string>) =>
      d.server.fetch('/v1/git/files/repo.git/info/refs?service=git-upload-pack', { headers });
    const b = await refsOf(forUser('user-b'));
    expect([b.status, await b.text()]).toEqual([200, expect.stringContaining('refs/heads/main')]);
    expect((await refsOf(forUser('user-c'))).status).toBe(404);
    expect((await refsOf(forUser('user-b', KEYS.tasks.service))).status).toBe(403);
    expect((await refsOf(forUser('user-a, user-b'))).status).toBe(403);
    expect(records).toEqual([]);
  });

  it('a fetch of a repo that is not there yet is NO_REPO after its record; a push makes the repo after its record', async () => {
    const token = await as('admin-1', 'admin');
    const [reason, user] = ['x-agentage-admin-reason', 'x-agentage-admin-user'];
    const got = await d.server.fetch('/v1/git/files/repo.git/info/refs?service=git-upload-pack', {
      headers: {
        'x-agentage-service': KEYS.notes.service,
        authorization: token,
        [reason]: 'ticket 8',
        [user]: 'user-7',
      },
    });
    const code = ((await got.json()) as { error: { code: string } }).error.code;
    expect([got.status, code]).toEqual([404, 'NO_REPO']);
    expect(existsSync(join(d.dataDir, 'user-7'))).toBe(false);
    expect(records.map((r) => [r.op, r.targetUser])).toEqual([['git-upload-pack', 'user-7']]);
    records.length = 0;
    const work = await workTree(1);
    const push = await git(work, [
      ...boss(token, 'user-7', 'ticket 8'),
      'push',
      '-q',
      own(),
      'main',
    ]);
    expect(push.code).toBe(0);
    expect(await head(repoOf('user-7'))).toBe(await head(work));
    expect(records.map((r) => [r.op, r.targetUser, r.reason])).toEqual([
      ['git-receive-pack', 'user-7', 'ticket 8'],
      ['git-receive-pack', 'user-7', 'ticket 8'],
    ]);
  });

  it('with the audit store down the push is refused and the folder of the user is not made', async () => {
    up = false;
    const work = await workTree(1);
    const push = await git(work, [
      ...boss(await as('admin-1', 'admin'), 'user-9'),
      'push',
      own(),
      'main',
    ]);
    expect(push.code).not.toBe(0);
    expect(push.err).toContain('503');
    expect(existsSync(join(d.dataDir, 'user-9'))).toBe(false);
  });
});
