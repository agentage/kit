import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { type Writable } from 'node:stream';
import { gitRun, leaves, sqliteCopy, stageTree, tarTo } from './ops-tree.js';

// Members as the estate backup reads them: <top>/<ext>/sqlite/<name>/db.sqlite, <top>/<ext>/git/<name>.bundle.
const stageLeaf = async (leaf: string, to: string) => {
  const type = leaf.split('/').at(-2);
  if (type === 'sqlite') {
    const db = join(leaf, 'db.sqlite');
    if (!(await lstat(db).catch(() => undefined))?.isFile()) return;
    await mkdir(to, { recursive: true, mode: 0o700 });
    return sqliteCopy(db, join(to, 'db.sqlite'));
  }
  const repo = join(leaf, 'repo.git');
  if (type !== 'git' || !existsSync(repo)) return;
  // git bundle refuses a repo with no ref; such a repo holds nothing to restore.
  if (!(await gitRun(repo, ['-C', repo, 'for-each-ref', '--count=1'])).trim()) return;
  await mkdir(dirname(to), { recursive: true, mode: 0o700 });
  await gitRun(repo, ['-C', repo, 'bundle', 'create', '-q', `${to}.bundle`, '--all']);
};

const stageTop = async (root: string, name: string, stage: string) => {
  if (name === '_migrations') return stageTree(join(root, name), join(stage, name));
  for (const leaf of await leaves(join(root, name), 3, true))
    await stageLeaf(leaf, join(stage, relative(root, leaf)));
};

// Every user, _global and _migrations (dot folders such as .deleted are left out), one tar to out.
export const snapshotTo = async (dataDir: string, stage: string, out: Writable) => {
  const root = resolve(dataDir);
  const tops = (await readdir(root, { withFileTypes: true }))
    .filter((t) => t.isDirectory() && !t.name.startsWith('.'))
    .map((t) => t.name);
  for (const name of tops) await stageTop(root, name, stage);
  await tarTo(
    stage,
    tops.filter((n) => existsSync(join(stage, n))),
    out
  );
};
