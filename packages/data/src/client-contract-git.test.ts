import { mkdtempSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudDatabases, runAsCaller } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { git, head, workTree } from './test-support/git-client.js';
import { as, sqlServer } from './test-support/sql-server.js';

// A real git client through the remote of the real ctx.db() client, against the real data app.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.25.0' },
  agentage: { id: 'notes', parts: { api: true }, databases: { files: { type: 'git' } } },
};
let up: Awaited<ReturnType<typeof sqlServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
const bearers: Record<string, string> = {};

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
  up = await sqlServer();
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
});
