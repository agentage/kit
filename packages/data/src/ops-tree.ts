import { execFile, spawn } from 'node:child_process';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { type Writable } from 'node:stream';
import { checkRepo } from './git-repo.js';
import { SEGMENT } from './sqlite-path.js';

// The folder of one user, or a throw: the same rule as the token sub, so never _global or a path.
export const userDir = (dataDir: string, user: string): string => {
  if (!SEGMENT.test(user)) throw new Error(`refused: "${user}" is not a user id`);
  return join(resolve(dataDir), user);
};

// True for a real folder, false only for a missing entry (any other error is thrown); a link in its place
// is refused, never followed.
export const realDir = async (path: string): Promise<boolean> => {
  const stat = await lstat(path).catch((err: unknown) => {
    if (!gone(err)) throw err;
    return undefined;
  });
  if (stat?.isSymbolicLink()) throw new Error(`refused: ${path} is a symbolic link`);
  return stat?.isDirectory() ?? false;
};

// A name that a call of the user removed or renamed after the walk listed it (ENOENT): it counts 0, and the
// walk goes on with the next entry. Any other error stops the command.
const gone = (err: unknown) => (err as { code?: unknown } | null)?.code === 'ENOENT';
const none = (err: unknown): number => {
  if (!gone(err)) throw err;
  return 0;
};
const noEntries = (err: unknown): never[] => {
  if (!gone(err)) throw err;
  return [];
};

// The real folders depth levels below dir (links are not folders here); skipDots drops dot names. A folder
// that is gone after its listing holds no leaves.
export const leaves = async (dir: string, depth: number, skipDots = false): Promise<string[]> => {
  if (depth === 0) return [dir];
  const subs = (await readdir(dir, { withFileTypes: true }).catch(noEntries)).filter(
    (e) => e.isDirectory() && !(skipDots && e.name.startsWith('.'))
  );
  const deeper = subs.map((e) => leaves(join(dir, e.name), depth - 1, skipDots));
  return (await Promise.all(deeper)).flat();
};

const GIT_ENV = {
  PATH: '/usr/bin:/bin',
  HOME: tmpdir(),
  LC_ALL: 'C',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};
const GIT_CONFIG = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always'];

// Git with the hooks off and the file protocol on, on a repo that may have alternates: a repo that is read.
// maxBuffer lifts the cap of the read in bytes; stderr gets the text of git as it is.
export const gitIn = (at: string, args: string[], maxBuffer?: number, stderr?: Writable) =>
  new Promise<string>((done, failed) =>
    execFile('git', [...GIT_CONFIG, ...args], { env: GIT_ENV, maxBuffer }, (err, out, text) => {
      if (stderr && text) stderr.write(text);
      if (!err) return done(out);
      const gone = new Error(`git failed on ${at}: ${text.trim()}`) as Error & { code?: string };
      if (typeof err.code === 'string') gone.code = err.code;
      failed(gone);
    })
  );

export const gitRun = async (repo: string, args: string[]) => {
  await checkRepo(repo, false);
  return gitIn(repo, args);
};

// Over the pack protocol (--no-local), so a push meanwhile gives refs that each have their objects.
const mirror = (src: string, dst: string) =>
  gitRun(src, ['clone', '--mirror', '--no-local', '--template=', '--quiet', src, dst]);

// The SQLite online backup: a consistent copy while the service writes (WAL), never a raw copy.
export const sqliteCopy = async (src: string, dst: string) => {
  if (!(await lstat(src).catch(() => undefined))?.isFile()) return;
  const db = new DatabaseSync(src, { timeout: 5000 });
  try {
    await backup(db, dst);
  } finally {
    db.close();
  }
};

const SIDE_FILE = /\.sqlite-(wal|shm|journal)$/;

const copyEntry = async (src: string, dst: string, dir: boolean, name: string) => {
  if (dir && name.endsWith('.git')) return mirror(src, dst);
  if (dir) return stageTree(src, dst);
  if (name === 'db.sqlite') return sqliteCopy(src, dst);
  if (!SIDE_FILE.test(name)) await copyFile(src, dst);
};

// A copy of src in dst, git repos as bare repos; links, special files and dot names (.deleted, temp) are skipped.
export const stageTree = async (src: string, dst: string): Promise<void> => {
  await mkdir(dst, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(src, { withFileTypes: true })) {
    if ((!entry.isDirectory() && !entry.isFile()) || entry.name.startsWith('.')) continue;
    const [from, to] = [join(src, entry.name), join(dst, entry.name)];
    await copyEntry(from, to, entry.isDirectory(), entry.name);
  }
};

// The bytes of each file under dir, links counted as links. A name that is gone after its listing counts
// 0, and the walk goes on with the next entry.
export const treeBytes = async (dir: string): Promise<number> => {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(noEntries)) {
    const path = join(dir, entry.name);
    total += entry.isDirectory()
      ? await treeBytes(path)
      : await lstat(path).then((info) => info.size, none);
  }
  return total;
};

// One tar of names in dir to out, streamed by the tar of the image (fixed argument list).
export const tarTo = (dir: string, names: string[], out: Writable) =>
  new Promise<void>((done, failed) => {
    if (names.length === 0) return void out.write(Buffer.alloc(1024), () => done());
    const child = spawn('tar', ['-c', '-f', '-', '-C', dir, '--', ...names], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.stdout.pipe(out, { end: false });
    child.on('error', failed);
    child.on('close', (code) => (code === 0 ? done() : failed(new Error(`tar exited ${code}`))));
  });
