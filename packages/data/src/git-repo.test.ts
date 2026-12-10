import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdsRefs, repoBytes } from './git-repo.js';

let root = '';
let vanish: (() => void) | undefined;
// The listing of a folder comes, then an entry goes before the walk reads it: what a drop does meanwhile.
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof fsp>();
  return {
    ...real,
    readdir: async (...args: Parameters<typeof fsp.readdir>) => {
      const got = await real.readdir(...args);
      vanish?.();
      return got;
    },
  };
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'git-repo-'));
  vanish = undefined;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A bare repo folder with no git process: the service reads it from the folder.
let made = 0;
const bare = (files: Record<string, string>) => {
  const repo = join(root, `repo-${made++}.git`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    if (text !== null) writeFileSync(join(repo, name), text);
  }
  return repo;
};
const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];

describe('holdsRefs', () => {
  it('a loose ref is a file under refs/, a .lock file is none', async () => {
    expect(await holdsRefs(bare({ 'refs/heads/main': A }))).toBe(true);
    expect(await holdsRefs(bare({ 'refs/heads/v/notes': A }))).toBe(true);
    expect(await holdsRefs(bare({ 'refs/heads/main.lock': A }))).toBe(false);
  });

  it('a packed ref is a line of packed-refs: a header alone and a peeled line hold none', async () => {
    expect(
      await holdsRefs(bare({ 'packed-refs': '# pack-refs with: peeled fully-peeled sorted \n' }))
    ).toBe(false);
    expect(
      await holdsRefs(
        bare({ 'packed-refs': `# pack-refs with: peeled fully-peeled sorted \n^${B}\n` })
      )
    ).toBe(false);
    expect(
      await holdsRefs(
        bare({
          'packed-refs': `# pack-refs with: peeled fully-peeled sorted \n${A} refs/heads/main\n^${B}\n`,
        })
      )
    ).toBe(true);
    expect(await holdsRefs(join(root, 'nowhere.git'))).toBe(false);
  });
});

describe('repoBytes', () => {
  it('counts each file, and skips an entry that is gone while it walks', async () => {
    const repo = bare({
      HEAD: 'ref: refs/heads/main\n',
      'objects/gone': '01234',
      'objects/kept': '0123456789',
    });
    expect(await repoBytes(repo)).toBe(21 + 5 + 10);
    const second = bare({
      HEAD: 'ref: refs/heads/main\n',
      'objects/gone': '01234',
      'objects/kept': '0123456789',
    });
    vanish = () => rmSync(join(second, 'objects', 'gone'), { force: true });
    expect(await repoBytes(second)).toBe(21 + 10);
    expect(await repoBytes(join(root, 'nowhere.git'))).toBe(0);
  });
});
