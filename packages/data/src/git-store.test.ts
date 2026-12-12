import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AuditRecord } from './audit.js';
import { gitHome, namedRepo } from './git-repo.js';
import { createGitSlots } from './git-slots.js';
import { KEYS } from './test-support/fixture.js';
import { auth, git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

const records: AuditRecord[] = [];
let [s, up] = [{} as Awaited<ReturnType<typeof sqlServer>>, true];
// The path of the database and of a named repo; TestServer.fetch adds the base itself.
const path = (more: { name?: string; repo?: string } = {}) =>
  `/v1/git/${more.name ?? 'files'}${more.repo ? `/${more.repo}` : ''}`;
const homeOf = (sub: string) => gitHome(s.dataDir, { sub, ext: 'notes', name: 'files' });
const repoOf = (sub: string, repo: string) => namedRepo(homeOf(sub), repo);
const headers = (token: string, target?: string, key = KEYS.notes.service) => ({
  'x-agentage-service': key,
  authorization: token,
  ...(target && { 'x-agentage-admin-reason': 'ticket 10', 'x-agentage-admin-user': target }),
});
// [status, body]: GET /v1/git/files, or the DELETE of one named repo, as a user or through the admin door.
const call = async (
  method: 'GET' | 'DELETE',
  token: string,
  more: Parameters<typeof path>[0] & { target?: string } = {}
) => {
  const res = await s.server.fetch(path(more), {
    method,
    headers: headers(token, more.target),
  });
  const text = await res.text();
  return [res.status, text ? JSON.parse(text) : ''] as const;
};
const [status, error] = [
  (got: readonly [number, unknown]) => got[0],
  (got: readonly [number, unknown]) => (got[1] as { error: { code: string } }).error.code,
];
const push = async (token: string, repo: string) => {
  const work = await workTree(1);
  expect(
    (
      await git(work, [
        ...auth(token),
        'push',
        '-q',
        `${s.server.url}${path({ repo })}/repo.git`,
        'main',
      ])
    ).code
  ).toBe(0);
  return head(work);
};

beforeAll(async () => {
  s = await sqlServer({
    audit: {
      write: async (r) => {
        if (!up) throw new Error('audit store down');
        records.push(r);
      },
    },
  });
});
beforeEach(() => void ((records.length = 0), (up = true)));
afterAll(async () => s.close());

describe('the list and the drop of the named repos of a git database', () => {
  let [shaB, shaDefault] = ['', ''];

  it('lists the named repos that hold a ref, and only those of the caller', async () => {
    const [a, b] = [await as('user-a'), await as('user-b')];
    expect(await call('GET', a)).toEqual([200, { success: true, data: [] }]);
    await push(a, 'vault-2');
    await push(a, 'vault-1');
    shaB = await push(b, 'vault-1');
    expect(await call('GET', await as('user-a', 'read'))).toEqual([
      200,
      { success: true, data: ['vault-1', 'vault-2'] },
    ]);
    expect(await call('GET', b)).toEqual([200, { success: true, data: ['vault-1'] }]);
    // The advertisement of a push makes the repo. With no push after it the repo has no ref.
    const empty = await s.server.fetch(
      path({ repo: 'empty' }) + '/repo.git/info/refs?service=git-receive-pack',
      {
        headers: headers(a),
      }
    );
    await empty.text();
    expect(existsSync(repoOf('user-a', 'empty'))).toBe(true);
    // The repo of the database is not a named one.
    const own = await workTree(1);
    shaDefault = await head(own);
    expect(
      (await git(own, [...auth(a), 'push', '-q', `${s.server.url}/v1/git/files/repo.git`, 'main']))
        .code
    ).toBe(0);
    expect(await call('GET', a)).toEqual([200, { success: true, data: ['vault-1', 'vault-2'] }]);
  });

  it('drops one named repo with its folder; a second drop is 204; the other repos stay', async () => {
    const a = await as('user-a');
    expect(await call('DELETE', a, { repo: 'vault-1' })).toEqual([204, '']);
    expect(existsSync(join(homeOf('user-a'), 'vault-1'))).toBe(false);
    expect(await call('DELETE', a, { repo: 'vault-1' })).toEqual([204, '']);
    expect(await call('GET', a)).toEqual([200, { success: true, data: ['vault-2'] }]);
    expect(await head(repoOf('user-b', 'vault-1'))).toBe(shaB);
    expect(await head(join(homeOf('user-a'), 'repo.git'))).toBe(shaDefault);
  });

  it('refuses a read token on the drop, another key, a database that is not git, and a bad name', async () => {
    const [read, a] = [await as('user-a', 'read'), await as('user-a')];
    const refused = await call('DELETE', read, { repo: 'vault-2' });
    expect([refused[0], error(refused)]).toEqual([403, 'FORBIDDEN']);
    const other = await s.server.fetch(path(), {
      headers: headers(a, undefined, KEYS.tasks.service),
    });
    await other.text();
    expect(other.status).toBe(403);
    expect(status(await call('GET', a, { name: 'lite' }))).toBe(404);
    expect(error(await call('GET', a, { name: 'lite' }))).toBe('UNDECLARED');
    expect(error(await call('DELETE', a, { repo: 'a.b' }))).toBe('BAD_NAME');
    // The repo of the database cannot go through the drop.
    expect(status(await call('DELETE', a, { repo: 'repo.git' }))).toBe(400);
    expect(existsSync(join(homeOf('user-a'), 'vault-2'))).toBe(true);
  });

  it('a push that runs in the database holds the drop: BUSY', async () => {
    const slots = createGitSlots(4, 1);
    const one = await sqlServer({ git: { slots } });
    const token = await as('user-t');
    const work = await workTree(1);
    expect(
      (
        await git(work, [
          ...auth(token),
          'push',
          '-q',
          `${one.server.url}${path({ repo: 'v' })}/repo.git`,
          'main',
        ])
      ).code
    ).toBe(0);
    const drop = () =>
      one.server.fetch(path({ repo: 'v' }), {
        method: 'DELETE',
        headers: headers(token),
      });
    const free = slots.lock(gitHome(one.dataDir, { sub: 'user-t', ext: 'notes', name: 'files' }));
    const busy = await drop();
    expect([busy.status, ((await busy.json()) as { error: { code: string } }).error.code]).toEqual([
      429,
      'BUSY',
    ]);
    free();
    const gone = await drop();
    expect([gone.status, await gone.text()]).toEqual([204, '']);
    await one.close();
  });

  it('a user that is being deleted gets UNAVAILABLE on both, and the repo stays', async () => {
    await s.deleting.close('user-b');
    try {
      expect(error(await call('DELETE', await as('user-b'), { repo: 'vault-1' }))).toBe(
        'UNAVAILABLE'
      );
      expect(status(await call('GET', await as('user-b')))).toBe(503);
      expect(await head(repoOf('user-b', 'vault-1'))).toBe(shaB);
    } finally {
      s.deleting.release('user-b');
    }
  });

  it('a push in flight holds the close of its user until it ends', async () => {
    const req = request(`${s.server.url}${path()}/repo.git/git-receive-pack`, {
      method: 'POST',
      headers: {
        ...headers(await as('user-b')),
        'content-type': 'application/x-git-receive-pack-request',
        'transfer-encoding': 'chunked',
      },
    });
    req.on('error', () => undefined);
    // The body never ends, so the call stays in flight once it passed the guard; a late call fails the test.
    req.write('0032');
    await new Promise((done) => setTimeout(done, 500));
    let closed = false;
    const closing = s.deleting.close('user-b').then(() => void (closed = true));
    await new Promise((done) => setTimeout(done, 300));
    expect(closed).toBe(false);
    req.destroy();
    await closing;
    s.deleting.release('user-b');
  });

  it('through the admin door a list and a drop write a record first; with the store down nothing goes', async () => {
    const boss = await as('admin-1', 'admin');
    expect(await call('GET', boss, { target: 'user-b' })).toEqual([
      200,
      { success: true, data: ['vault-1'] },
    ]);
    expect(records.map((r) => [r.op, r.route, r.targetUser])).toEqual([
      ['list', 'GET /v1/git/files', 'user-b'],
    ]);
    records.length = 0;
    up = false;
    expect(status(await call('DELETE', boss, { repo: 'vault-1', target: 'user-b' }))).toBe(503);
    expect(await head(repoOf('user-b', 'vault-1'))).toBe(shaB);
    up = true;
    expect(await call('DELETE', boss, { repo: 'vault-1', target: 'user-b' })).toEqual([204, '']);
    expect(records.map((r) => [r.op, r.route, r.targetUser, r.adminSub, r.reason])).toEqual([
      ['drop', 'DELETE /v1/git/files/vault-1', 'user-b', 'admin-1', 'ticket 10'],
    ]);
    // A user token with the door headers is not an admin.
    expect(status(await call('GET', await as('user-a'), { target: 'user-b' }))).toBe(403);
    expect(existsSync(join(homeOf('user-b'), 'vault-1'))).toBe(false);
  });
});
