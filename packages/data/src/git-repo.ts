import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { GIT_SETTINGS, type GitStart, gitOutput } from './git-process.js';
import { SEGMENT, type SqliteParts, sqlitePath } from './sqlite-path.js';

// The host kind whose engine counts here.
const HOST = { kind: 'cloud' } as const;

export const DEFAULT_REPO = 'repo.git';

// The limits of the git service, shared with ops split-git: the refs of one repo and the named repos of
// one database. git-route.ts refuses a push over them.
export const MAX_REFS = 1000;
export const MAX_REPOS = 1000;

const undeclared = (name: string, why: string) =>
  kit.fail('NOT_FOUND', `database ${name}: ${why}`, { code: 'UNDECLARED' });
type Entry = Parameters<typeof kit.databaseTypeOf>[0];

// Only an own, user (not global) database of cloud type git; a use <owner>.<name> comes later. The entry
// is the answer: a route reads the keys of the database on it.
export const declaredGit = (file: DataFile, service: string, name: string): Entry => {
  if (!kit.DatabaseNameSchema.safeParse(name).success)
    throw undeclared(name, 'not an own database name');
  const declared = file.services[service]?.databases ?? {};
  const entry = Object.hasOwn(declared, name) ? declared[name] : undefined;
  if (!entry || kit.databaseTypeOf(entry, HOST.kind) !== 'git')
    throw undeclared(name, `${file.services[service]?.ext} declares no such git database`);
  if (kit.isGlobalDatabase(entry)) throw undeclared(name, 'a global database is not served yet');
  return entry;
};

// <dataDir>/<sub>/<ext>/git/<name>: the folder of a git database, which holds its repos.
// sqlitePath checks the same three verified parts.
export const gitHome = (dataDir: string, parts: SqliteParts): string =>
  join(dirname(dirname(dirname(sqlitePath(dataDir, parts)))), 'git', parts.name);

// The repo of the database itself: <home>/repo.git.
export const gitRepoPath = (dataDir: string, parts: SqliteParts): string =>
  join(gitHome(dataDir, parts), DEFAULT_REPO);

// A named repo beside it, <home>/<repo>/repo.git: one for each set of data of the user, as a vault. The
// name is a plain folder name, as the user id is.
export const namedRepo = (home: string, repo: string): string => {
  if (!SEGMENT.test(repo))
    throw kit.fail('VALIDATION_ERROR', 'the repo name is not a safe folder name', {
      code: 'BAD_NAME',
    });
  return join(home, repo, DEFAULT_REPO);
};

// The named repos of a database, sorted. The repo itself is not one of them.
export const namedRepos = async (home: string): Promise<string[]> => {
  const entries = await readdir(home, { withFileTypes: true }).catch(() => []);
  const names: string[] = [];
  for (const entry of entries)
    if (
      entry.isDirectory() &&
      entry.name !== DEFAULT_REPO &&
      existsSync(join(home, entry.name, DEFAULT_REPO))
    )
      names.push(entry.name);
  return names.sort();
};

// Whether the repo holds a ref, read from its folder and not through git (one process by repo would be
// slow): a loose ref is a file under refs/, a packed one is a line of packed-refs. A repo that a refused
// push left empty holds none.
export const holdsRefs = async (repo: string): Promise<boolean> => {
  const packed = await readFile(join(repo, 'packed-refs'), 'utf8').catch(() => '');
  if (packed.split('\n').some((line) => line && !line.startsWith('#') && !line.startsWith('^')))
    return true;
  const under = async (dir: string): Promise<boolean> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && !entry.name.endsWith('.lock')) return true;
      if (entry.isDirectory() && (await under(join(dir, entry.name)))) return true;
    }
    return false;
  };
  return under(join(repo, 'refs'));
};

// The named repos of a database that hold a ref, sorted: what a list answers.
export const listedRepos = async (home: string): Promise<string[]> => {
  const names = await namedRepos(home);
  const held = await Promise.all(names.map((name) => holdsRefs(join(home, name, DEFAULT_REPO))));
  return names.filter((_, at) => held[at]);
};

// The repo config is written by ensureRepo of the service and by ops split-git --copy: a push writes
// objects and refs, never config.
export const configText = (): string => {
  const lines = ['[core]', '\trepositoryformatversion = 0', '\tbare = true'];
  let section = 'core';
  for (const [key, value] of GIT_SETTINGS) {
    const at = key.lastIndexOf('.');
    const [head, sub] = key.slice(0, at).split('.');
    const one = sub ? `${head} "${sub}"` : `${head}`;
    if (one !== section) lines.push(`[${one}]`);
    section = one;
    lines.push(`\t${key.slice(at + 1)} = ${value}`);
  }
  return `${lines.join('\n')}\n`;
};

// A bare repo with HEAD on main, no template (so no hooks folder content), made beside and renamed in.
export const ensureRepo = async (start: GitStart, repo: string): Promise<void> => {
  if (existsSync(repo)) return;
  await mkdir(dirname(repo), { recursive: true, mode: 0o700 });
  const temp = `${repo}.new-${randomBytes(6).toString('hex')}`;
  const args = ['init', '--quiet', '--bare', '--template=', '--initial-branch=main', temp];
  try {
    if ((await gitOutput(start, dirname(repo), args)) === undefined)
      throw kit.fail('UNAVAILABLE', 'git init failed');
    await writeFile(join(temp, 'config'), configText(), { mode: 0o600 });
  } catch (error) {
    // The folder of a named repo goes when nothing is in it, so it does not count as a repo.
    await rm(temp, { recursive: true, force: true });
    await rmdir(dirname(repo)).catch(() => undefined);
    throw error;
  }
  await rename(temp, repo).catch(() => rm(temp, { recursive: true, force: true }));
};

// Alternates would let this repo read the objects of another; a left quarantine is dropped.
export const checkRepo = async (repo: string, writer: boolean): Promise<void> => {
  const info = join(repo, 'objects', 'info');
  if (existsSync(join(info, 'alternates')) || existsSync(join(info, 'http-alternates')))
    throw kit.fail('UNAVAILABLE', 'the repo has alternates');
  if (!writer) return;
  const left = (await readdir(join(repo, 'objects'))).filter((n) =>
    /^(incoming|tmp_objdir)-/.test(n)
  );
  await Promise.all(
    left.map((n) => rm(join(repo, 'objects', n), { recursive: true, force: true }))
  );
};

// The bytes of every file in the repo, links not followed. The walk runs with no lock after a push, so an
// entry that a drop removed after its listing counts 0, and the walk goes on with the next entry: the total
// is that of what is there.
const gone = (err: unknown) => (err as { code?: unknown } | null)?.code === 'ENOENT';
const none = (err: unknown): number => {
  if (!gone(err)) throw err;
  return 0;
};
const noEntries = (err: unknown): never[] => {
  if (!gone(err)) throw err;
  return [];
};
export const repoBytes = async (dir: string): Promise<number> => {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(noEntries)) {
    const path = join(dir, entry.name);
    total += entry.isDirectory()
      ? await repoBytes(path)
      : await lstat(path).then((info) => info.size, none);
  }
  return total;
};

// The refs of the repo now, or undefined past max (one line of each ref, 2 bytes).
export const refCount = async (start: GitStart, repo: string, max: number) => {
  const out = await gitOutput(start, repo, ['for-each-ref', '--format=x'], max * 2);
  return out === undefined ? undefined : out.split('\n').filter(Boolean).length;
};
