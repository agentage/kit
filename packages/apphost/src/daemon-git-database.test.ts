import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import { gitPackage, GIT_DB_MANIFEST } from '../../extension/src/test-support/git-fixture.js';
import { BUILT_MAIN as MAIN } from '../../extension/src/test-support/launch-spec.js';
import { forkLaunch } from './child.js';
import { sealOf } from './seal.js';
import { gitFoldersOf } from './launch-of.js';

const SEALED = sealOf(process.versions.node) === 'on';

let h: Harness;
const data = async (method: string, path: string) =>
  ((await h.call(method, path)).body as { data: Record<string, string> }).data;

describe('the git folders of a child spec', () => {
  it('names each own git database in the folder of the user, and no used one', () => {
    const targets = {
      vaults: {
        owner: 'memory',
        name: 'vaults',
        mode: 'own' as const,
        ownerDir: '/p',
        type: 'git' as const,
      },
      shared: {
        owner: 'memory',
        name: 'shared',
        mode: 'own' as const,
        ownerDir: '/p',
        type: 'git' as const,
        global: true,
      },
      state: { owner: 'memory', name: 'state', mode: 'own' as const, ownerDir: '/p' },
      'other.files': {
        owner: 'other',
        name: 'files',
        mode: 'read' as const,
        ownerDir: '/o',
        type: 'git' as const,
      },
    };
    expect(gitFoldersOf('/cfg/data', 'u_a', targets)).toEqual({
      vaults: join('/cfg/data', 'u_a', 'memory', 'git', 'vaults'),
      shared: join('/cfg/data', '_global', 'memory', 'git', 'shared'),
    });
    expect(gitFoldersOf('/cfg/data', undefined, targets)['vaults']).toBe(
      join('/cfg/data', '_local', 'memory', 'git', 'vaults')
    );
  });
});

describe.runIf(SEALED)('a git database in a sealed child', () => {
  beforeAll(async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    h = await startHarness({ launch: forkLaunch(MAIN, undefined, 60) });
    await h.call('POST', '/host/extensions', { source: await gitPackage(GIT_DB_MANIFEST) });
  }, 60_000);
  afterAll(async () => {
    await h.daemon.stop();
    vi.restoreAllMocks();
  });

  it('gives the child the folder of the user, the child-process grant, and no SQL', async () => {
    const cwd = join(h.configDir, 'data', '_local', 'gitdb', 'git', 'vaults');
    expect(await data('POST', '/api/gitdb/g')).toEqual({
      cwd,
      remote: false,
      sql: 'NOT_ALLOWED',
    });
    expect(existsSync(join(cwd, 'main.git', 'HEAD'))).toBe(true);
    expect((await h.call('GET', '/health')).body).toMatchObject({
      status: 'ok',
      extensions: [{ id: 'gitdb', state: 'running', seal: 'partial' }],
    });
  });

  it('node:fs stays sealed for the child outside its folders', async () => {
    const outside = encodeURIComponent(join(h.configDir, 'daemon.json'));
    expect(await data('GET', `/api/gitdb/r?path=${outside}`)).toEqual({
      code: 'ERR_ACCESS_DENIED',
    });
  });
});
