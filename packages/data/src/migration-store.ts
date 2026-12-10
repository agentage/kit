import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, realpath, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fail, migrationsIn, SharedError } from '@agentage/extension/internal';
import { digestOf, type MigrationFile, sortOut } from './migration-files.js';

// Runs the whole set on an empty database; it throws when the set fails.
export type Validate = (sqlDir: string, dbFile: string) => Promise<void>;

const CREATE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const unsafe = (why: string) => fail('UNAVAILABLE', `the migrations folder is not safe: ${why}`);

// One level at a time: a symlink or a plain file in the chain is refused before anything is made in it.
const folder = async (parent: string, name: string): Promise<string> => {
  const path = join(parent, name);
  await mkdir(path, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e;
  });
  if (!(await lstat(path)).isDirectory()) throw unsafe(`${path} is not a plain folder`);
  return path;
};

// <dataDir>/_migrations/<ext>/<name>, every level plain, and its real path the expected one.
const dirOf = async (dataDir: string, parts: string[]): Promise<string> => {
  let path = resolve(dataDir);
  for (const part of ['_migrations', ...parts]) path = await folder(path, part);
  const expected = join(await realpath(dataDir), '_migrations', ...parts);
  if ((await realpath(path)) !== expected) throw unsafe('a folder in the path is a link');
  return path;
};

const write = async (path: string, text: string) => {
  const handle = await open(path, CREATE, 0o600);
  try {
    await handle.writeFile(text, 'utf8');
  } finally {
    await handle.close();
  }
};

// The reader: a stored folder is read only when no folder of its path is a link (a missing one has no files).
export const assertPlainDir = async (dataDir: string, parts: string[]): Promise<void> => {
  const path = join(resolve(dataDir), '_migrations', ...parts);
  const real = await realpath(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return path;
    throw unsafe(e.code ?? 'unreadable');
  });
  if (real !== join(await realpath(dataDir), '_migrations', ...parts))
    throw unsafe('a folder in the path is a link');
};

// A stored file that is no plain file is a fault of the store (503), never a bad call.
export const unavailable = (err: unknown): never => {
  throw err instanceof SharedError ? fail('UNAVAILABLE', err.message) : err;
};

const MAX_QUEUE = 4;
const lock = new Map<string, Promise<unknown>>();
const queued = new Map<string, number>();
const serial = <T>(key: string, work: () => Promise<T>): Promise<T> => {
  const waiting = queued.get(key) ?? 0;
  if (waiting >= MAX_QUEUE)
    return Promise.reject(fail('RATE_LIMITED', `${MAX_QUEUE} migrations queued`, { code: 'BUSY' }));
  queued.set(key, waiting + 1);
  const done = () => queued.set(key, (queued.get(key) ?? 1) - 1);
  const run = (lock.get(key) ?? Promise.resolve()).then(work, work);
  const tail = run.catch(() => undefined);
  lock.set(key, tail);
  return run.finally(() => (done(), lock.get(key) === tail && lock.delete(key)));
};

// The files go to a staging folder, run on an empty database, and only then join the folder.
const stageAndPublish = async (
  dir: string,
  files: MigrationFile[],
  fresh: string[],
  v: Validate
) => {
  const stage = await folder(join(dir, '..'), `.stage-${randomUUID()}`);
  try {
    const sqlDir = await folder(stage, 'sql');
    for (const f of files) await write(join(sqlDir, f.name), f.sql);
    await v(sqlDir, join(stage, 'db.sqlite'));
    for (const name of fresh) await link(join(sqlDir, name), join(dir, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
};

// The name of a staging folder. A crash between its making and its removal leaves it: no reader looks in it,
// and the operator commands skip each dot name.
const STAGED = /^\.stage-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The staging folders under `<dataDir>/_migrations/<ext>/` that a crash left. Each one is named
// `<ext>/<name>`: in `removed`, or in `failed` when it stayed. An error on one folder stops nothing.
// The service is one process by container and no migration runs at its start, so the start calls this. A link
// is never followed: `_migrations` and the folder of an extension must be plain folders.
export const cleanStages = async (
  dataDir: string
): Promise<{ removed: string[]; failed: string[] }> => {
  const root = join(resolve(dataDir), '_migrations');
  const removed: string[] = [];
  const failed: string[] = [];
  const plain = async (path: string) =>
    (await lstat(path).catch(() => undefined))?.isDirectory() ?? false;
  if (!(await plain(root))) return { removed, failed };
  const exts = await readdir(root, { withFileTypes: true }).catch(() => undefined);
  if (!exts) return { removed, failed: ['_migrations/'] };
  for (const ext of exts) {
    if (!ext.isDirectory()) continue;
    const dir = join(root, ext.name);
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => undefined);
    if (!entries) {
      failed.push(`${ext.name}/`);
      continue;
    }
    for (const entry of entries) {
      if (!STAGED.test(entry.name)) continue;
      const name = `${ext.name}/${entry.name}`;
      // A link of that name goes as a link: its target stays.
      await rm(join(dir, entry.name), { recursive: true, force: true }).then(
        () => void removed.push(name),
        () => void failed.push(name)
      );
    }
  }
  return { removed, failed };
};

// The files of one database: the new ones are stored; false when none was new.
export const storeMigrations = (
  dataDir: string,
  [ext, name]: [string, string],
  files: MigrationFile[],
  validate: Validate
): Promise<{ stored: string[]; unchanged: string[]; version: number; changed: boolean }> =>
  serial(`${dataDir}/${ext}/${name}`, async () => {
    const dir = await dirOf(dataDir, [ext, name]);
    const held = new Map(
      (await migrationsIn(dir).catch(unavailable)).map((m) => [m.name, digestOf(m.sql)])
    );
    const { fresh, unchanged } = sortOut(held, files);
    const stored = fresh.map((f) => f.name);
    if (fresh.length > 0) await stageAndPublish(dir, files, stored, validate);
    return { stored, unchanged, version: files.length, changed: fresh.length > 0 };
  });
