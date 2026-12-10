import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { type Writable } from 'node:stream';
import { DEFAULT_REPO, namedRepos } from './git-repo.js';
import { gitRun, leaves, sqliteCopy, stageTree, tarTo } from './ops-tree.js';
import { SEGMENT } from './sqlite-path.js';

// One bare repo as a bundle. git bundle refuses a repo with no ref: such a repo holds nothing to restore.
const bundleTo = async (repo: string, to: string) => {
  if (!(await gitRun(repo, ['-C', repo, 'for-each-ref', '--count=1'])).trim()) return;
  await mkdir(dirname(to), { recursive: true, mode: 0o700 });
  await gitRun(repo, ['-C', repo, 'bundle', 'create', '-q', to, '--all']);
};

// Members as the estate backup reads them: <top>/<ext>/sqlite/<name>/db.sqlite, <top>/<ext>/git/<name>.bundle,
// and <top>/<ext>/git/<name>/<repo>.bundle for each named repo of that database.
const stageLeaf = async (leaf: string, to: string) => {
  const type = leaf.split('/').at(-2);
  if (type === 'sqlite') {
    const db = join(leaf, 'db.sqlite');
    if (!(await lstat(db).catch(() => undefined))?.isFile()) return;
    await mkdir(to, { recursive: true, mode: 0o700 });
    return sqliteCopy(db, join(to, 'db.sqlite'));
  }
  if (type !== 'git') return;
  if (existsSync(join(leaf, DEFAULT_REPO)))
    await bundleTo(join(leaf, DEFAULT_REPO), `${to}.bundle`);
  // A folder with a name that the service refuses was not made by it: it is no member.
  for (const name of (await namedRepos(leaf)).filter((n) => SEGMENT.test(n)))
    await bundleTo(join(leaf, name, DEFAULT_REPO), join(to, `${name}.bundle`));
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
