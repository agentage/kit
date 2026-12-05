import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandsOf } from './git-body.js';
import { gitRepoPath } from './git-repo.js';
import { auth, git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

// A quota a first small push fits in and a 512 KiB random blob does not.
const QUOTA = 256 * 1024;
let s: Awaited<ReturnType<typeof sqlServer>>;
const url = () => `${s.server.url}/v1/git/files/repo.git`;
const repoOf = (sub: string) => gitRepoPath(s.dataDir, { sub, ext: 'notes', name: 'files' });
const packs = (sub: string) => readdirSync(join(repoOf(sub), 'objects', 'pack')).sort();
const quarantine = (sub: string) =>
  readdirSync(join(repoOf(sub), 'objects')).filter((n) => /^(incoming|tmp_objdir)-/.test(n));

beforeAll(async () => {
  s = await sqlServer({ config: (c) => ({ ...c, git: { ...c.git, repoBytes: QUOTA } }) });
});
afterAll(async () => s.close());

describe('hostile pushes', () => {
  it('no hook runs: planted in the repo or carried in the pack', async () => {
    const a = auth(await as('user-h'));
    const work = await workTree(1);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    const marker = join(s.dataDir, 'hook-ran');
    const hooks = join(repoOf('user-h'), 'hooks');
    mkdirSync(hooks, { recursive: true });
    for (const name of [
      'pre-receive',
      'update',
      'post-receive',
      'post-update',
      'reference-transaction',
    ]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\necho ${name} >> ${marker}\n`);
      chmodSync(join(hooks, name), 0o755);
    }
    mkdirSync(join(work, 'hooks'));
    writeFileSync(join(work, 'hooks', 'post-receive'), `#!/bin/sh\ntouch ${marker}\n`, {
      mode: 0o755,
    });
    await git(work, ['add', '.']);
    await git(work, ['commit', '-qm', 'hook']);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  it('a push over the quota is refused and leaves the repo as it was', async () => {
    const a = auth(await as('user-q'));
    const work = await workTree(1);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    const [before, sha] = [packs('user-q'), await head(work)];
    const big = await workTree(1, 512 * 1024);
    const push = await git(big, [...a, 'push', '-f', url(), 'main:big']);
    expect(push.code).not.toBe(0);
    expect(push.err).toMatch(/maximum allowed size/);
    expect(packs('user-q')).toEqual(before);
    expect(quarantine('user-q')).toEqual([]);
    const listed = await git(work, [...a, 'ls-remote', url()]);
    expect(listed.out.trim().split('\n')).toEqual([`${sha}\tHEAD`, `${sha}\trefs/heads/main`]);
  });

  it('a force push and a ref outside heads and conflicts are refused', async () => {
    const a = auth(await as('user-r'));
    const work = await workTree(2);
    expect((await git(work, [...a, 'push', url(), 'main'])).code).toBe(0);
    await git(work, ['reset', '-q', '--hard', 'HEAD~1']);
    expect((await git(work, [...a, 'push', '-f', url(), 'main'])).code).not.toBe(0);
    expect((await git(work, [...a, 'push', url(), 'HEAD:refs/tags/t1'])).code).not.toBe(0);
    expect((await git(work, [...a, 'push', url(), 'HEAD:refs/conflicts/c1'])).code).toBe(0);
  });
});

describe('push head', () => {
  const line = (text: string) => (text.length + 4).toString(16).padStart(4, '0') + text;
  const zero = '0'.repeat(40);

  it('reads commands up to the flush and refuses odd refs', () => {
    const one = Buffer.from(
      `${line(`${zero} ${'a'.repeat(40)} refs/heads/main\0report-status\n`)}0000PACK`
    );
    expect(commandsOf(one)).toEqual([{ old: zero, next: 'a'.repeat(40), ref: 'refs/heads/main' }]);
    expect(commandsOf(one.subarray(0, 20))).toBeUndefined();
    for (const ref of [
      'refs/heads/../x',
      'refs/heads/a.lock',
      'refs/x/a',
      'HEAD',
      `refs/heads/${'a'.repeat(300)}`,
    ])
      expect(() => commandsOf(Buffer.from(`${line(`${zero} ${zero} ${ref}\n`)}0000`))).toThrow();
    expect(() => commandsOf(Buffer.from('zzzz'))).toThrow();
  });
});
