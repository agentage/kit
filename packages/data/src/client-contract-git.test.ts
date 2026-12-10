import { mkdtempSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Database, cloudDatabases, runAsCaller } from '@agentage/extension/internal';
import { type AuditRecord } from './audit.js';
import { KEYS } from './test-support/fixture.js';
import { git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

// A real git client through the remote of the real ctx.db() client, against the real data app.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: { id: 'notes', parts: { api: true }, databases: { files: { type: 'git' } } },
};
let up: Awaited<ReturnType<typeof sqlServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
const bearers: Record<string, string> = {};
const records: AuditRecord[] = [];
// The remote with its three members for the named repos.
type GitRemote = Required<NonNullable<Database['remote']>>;

// The handle's URL and headers, read inside the user's request scope, as git -c options.
const remoteOf = (sub: string) =>
  runAsCaller(
    { sub, scopes: ['notes:write'] },
    async () => {
      const remote = provider('files').remote;
      if (!remote) throw new Error('no remote');
      const headers = Object.entries(remote.headers());
      const opts = headers.flatMap(([k, v]) => ['-c', `http.extraHeader=${k}: ${v}`]);
      return { url: remote.url, opts };
    },
    bearers[sub]
  );

beforeAll(async () => {
  up = await sqlServer({ audit: { write: async (r) => void records.push(r) } });
  for (const sub of ['user-a', 'user-b']) bearers[sub] = await as(sub);
  const dir = await mkdtemp(join(tmpdir(), 'contract-git-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  await writeFile(join(dir, 'key'), KEYS.notes.service);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  const made = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') });
  if (!made) throw new Error('no provider');
  provider = made;
});
afterAll(() => up?.close());

describe('the ctx.db() cloud client on git', () => {
  it('user A pushes and clones through the remote; user B gets an own empty repo', async () => {
    const a = await remoteOf('user-a');
    const work = await workTree(2);
    expect((await git(work, [...a.opts, 'push', a.url, 'main'])).code).toBe(0);
    const clone = mkdtempSync(join(tmpdir(), 'git-clone-'));
    expect((await git(clone, [...a.opts, 'clone', '-q', a.url, '.'])).code).toBe(0);
    expect(await head(clone)).toBe(await head(work));
    const b = await remoteOf('user-b');
    expect(b.url).toBe(a.url);
    const empty = await git(clone, [...b.opts, 'ls-remote', b.url]);
    expect(empty.code).not.toBe(0);
    expect(empty.err).toContain('not found');
    const own = await workTree(1);
    expect((await git(own, [...b.opts, 'push', b.url, 'main'])).code).toBe(0);
    const listed = await git(own, [...b.opts, 'ls-remote', b.url]);
    expect(listed.out).toContain(await head(own));
    expect(listed.out).not.toContain(await head(work));
  });

  it('the named repos: a push makes one, repos() lists it for its caller, and drop() removes it', async () => {
    // The handle read inside the request scope of one user, as the code of an extension reads it.
    const scoped = async <T>(
      who: { sub: string; verb: string },
      work: (remote: Required<GitRemote>) => Promise<T>
    ) => {
      const { sub, verb } = who;
      const bearer = (bearers[`${sub}/${verb}`] ??= await as(sub, verb));
      return runAsCaller(
        { sub, scopes: [`notes:${verb}`] },
        async () => {
          const remote = provider('files').remote;
          if (!remote?.repo || !remote.repos || !remote.drop) throw new Error('no named repos');
          return work({ ...remote, repo: remote.repo, repos: remote.repos, drop: remote.drop });
        },
        bearer
      );
    };
    const opts = (remote: Required<GitRemote>) =>
      Object.entries(remote.headers()).flatMap(([k, v]) => ['-c', `http.extraHeader=${k}: ${v}`]);
    const a = { sub: 'user-a', verb: 'write' };
    bearers['admin-1'] ??= await as('admin-1', 'admin');
    expect(await scoped(a, (r) => r.repos())).toEqual([]);
    const one = await scoped(a, async (r) => ({ url: r.repo('vault-1'), opts: opts(r) }));
    const work = await workTree(1);
    expect((await git(work, [...one.opts, 'push', '-q', one.url, 'main'])).code).toBe(0);
    expect(await scoped({ sub: 'user-a', verb: 'read' }, (r) => r.repos())).toEqual(['vault-1']);
    expect(await scoped({ sub: 'user-b', verb: 'write' }, (r) => r.repos())).toEqual([]);
    // The drop of a name that the caller does not have is no error, and it removes nothing of another user.
    await scoped({ sub: 'user-b', verb: 'write' }, (r) => r.drop('vault-1'));
    const kept = await git(work, [...one.opts, 'ls-remote', one.url]);
    expect(kept.out).toContain(await head(work));
    await expect(
      scoped({ sub: 'user-a', verb: 'read' }, (r) => r.drop('vault-1'))
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(scoped(a, (r) => r.drop('a.b'))).rejects.toMatchObject({ code: 'BAD_NAME' });
    // Through the admin door: the list and the drop name the target user.
    const boss = (work: (remote: Required<GitRemote>) => Promise<unknown>) =>
      runAsCaller(
        { sub: 'admin-1', scopes: ['notes:admin'] },
        async () => {
          const remote = provider('files').admin('ticket 11', { user: 'user-a' }).remote;
          if (!remote?.repo || !remote.repos || !remote.drop) throw new Error('no named repos');
          return work({ ...remote, repo: remote.repo, repos: remote.repos, drop: remote.drop });
        },
        bearers['admin-1']
      );
    records.length = 0;
    expect(await boss((r) => r.repos())).toEqual(['vault-1']);
    await boss((r) => r.drop('vault-1'));
    expect(await boss((r) => r.repos())).toEqual([]);
    expect(records.map((r) => [r.type, r.adminSub, r.targetUser, r.reason, r.op])).toEqual([
      ['git', 'admin-1', 'user-a', 'ticket 11', 'list'],
      ['git', 'admin-1', 'user-a', 'ticket 11', 'drop'],
      ['git', 'admin-1', 'user-a', 'ticket 11', 'list'],
    ]);
    expect(await scoped(a, (r) => r.repos())).toEqual([]);
  });
});
