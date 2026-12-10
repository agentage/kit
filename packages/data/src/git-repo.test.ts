import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type * as fsp from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdsRefs, repoBytes } from './git-repo.js';

let root = '';
let vanish: (() => void) | undefined;
// The listing of a folder comes in a fixed order, then an entry goes before the walk reads it: what a drop
// does meanwhile. A disk has no fixed order, so the walk must meet the entry that goes before the entry that
// stays on each disk.
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof fsp>();
  const nameOf = (entry: unknown): string =>
    typeof entry === 'string' ? entry : (entry as { name: string }).name;
  return {
    ...real,
    readdir: async (...args: Parameters<typeof fsp.readdir>) => {
      const got = await real.readdir(...args);
      vanish?.();
      return Array.isArray(got) ? [...got].sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1)) : got;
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
    writeFileSync(join(repo, name), text);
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
  it('counts each file, and an entry that is gone after its listing counts 0', async () => {
    // The entries come by name: `gone` and `objects` before `zkept`. So the walk meets the entry that goes
    // before the one that stays, on each disk.
    const files = { HEAD: 'ref: refs/heads/main\n', gone: '01234', zkept: '0123456789' };
    expect(await repoBytes(bare(files))).toBe(21 + 5 + 10);
    // The listing of the repo folder comes, then a file goes before the walk reads it: what a drop does
    // meanwhile. The file after it is still counted.
    const second = bare(files);
    vanish = () => rmSync(join(second, 'gone'), { force: true });
    expect(await repoBytes(second)).toBe(21 + 10);
    // The same with a sub-folder: the listing of the repo comes, then the folder goes before the walk opens
    // it. The file after it is still counted.
    const third = bare({ HEAD: files.HEAD, 'objects/pack/x': '01234', zkept: files.zkept });
    vanish = () => rmSync(join(third, 'objects'), { recursive: true, force: true });
    expect(await repoBytes(third)).toBe(21 + 10);
    expect(await repoBytes(join(root, 'nowhere.git'))).toBe(0);
  });
});
