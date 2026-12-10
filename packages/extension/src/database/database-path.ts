import { existsSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { DatabaseNameSchema, ExtensionIdSchema } from '../manifest/primitives.schema.js';
import { SharedError } from '../shared/shared-error.js';

// The folder of a machine with no signed-in user, and of the global databases.
export const LOCAL_USER = '_local';
export const GLOBAL_USER = '_global';

export interface DatabasePlace {
  // The machine's data folder: the file is <dataDir>/<user>/<ownerId>/sqlite/<name>/db.sqlite
  // (a local postgres or git database: the folder <dataDir>/<user>/<ownerId>/<engine>/<name>).
  dataDir: string;
  ownerId: string;
  name: string;
  // The daemon's one user; left out, the folder is _local.
  user?: string;
  // A global database lives in _global, one for every user.
  global?: boolean;
}

// The data service's rule for a user folder: a sub that passes here passes there.
const SAFE_USER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const badName = (why: string) => new SharedError('BAD_NAME', why);

// A named repo of a git database has the rule of a user folder. The name is checked before a URL is made of
// it: a path made only of dots is shortened before it goes, so the check of the service alone comes too late.
export const repoName = (repo: string): string => {
  if (!SAFE_USER.test(repo))
    throw badName(`repo name ${JSON.stringify(repo)} is not a safe folder name`);
  return repo;
};

// A user that looks like an extension id would land in that extension's own data folder.
const userFolder = ({ user = LOCAL_USER, global }: DatabasePlace): string => {
  if (global) return GLOBAL_USER;
  const clash = ExtensionIdSchema.safeParse(user).success;
  if (user !== LOCAL_USER && (!SAFE_USER.test(user) || clash))
    throw badName(`database user ${JSON.stringify(user)} is not a safe folder name`);
  return user;
};

export const databaseFile = (p: DatabasePlace): string => {
  if (!ExtensionIdSchema.safeParse(p.ownerId).success)
    throw badName(`database owner ${JSON.stringify(p.ownerId)} is not an extension id`);
  if (!DatabaseNameSchema.safeParse(p.name).success)
    throw badName(`database name ${JSON.stringify(p.name)} is not [a-z][a-z0-9-]*`);
  const root = resolve(p.dataDir);
  const file = resolve(root, userFolder(p), p.ownerId, 'sqlite', p.name, 'db.sqlite');
  if (relative(root, file).startsWith('..')) throw badName(`database ${p.name} leaves ${root}`);
  return file;
};

// The folder of a local database that is not a sqlite file: <dataDir>/<user>/<ownerId>/<engine>/<name>, with
// the checks of databaseFile (postgres: the data folder of PGlite; git: the folder of the repos).
const engineDir = (p: DatabasePlace, engine: 'postgres' | 'git'): string =>
  resolve(databaseFile(p), '..', '..', '..', engine, p.name);
export const postgresDir = (p: DatabasePlace): string => engineDir(p, 'postgres');
export const gitDir = (p: DatabasePlace): string => engineDir(p, 'git');

// The admin door needs the data service of the cloud: every handle of a local host throws this.
export const noAdmin = (name?: string) => (): never => {
  throw new SharedError(
    'LOCAL_ADMIN',
    `${name ? `database ${name}` : 'this database'}: the admin door needs the data service of the cloud`
  );
};

// The owner's folder of one user: purge deletes it.
export const ownerDatabaseDir = (p: Omit<DatabasePlace, 'name'>): string =>
  dirname(dirname(dirname(databaseFile({ ...p, name: 'x' }))));

// The place before the user folder: <dataDir>/<ownerId>/sqlite/<name>.db.
export const legacyDatabaseFile = (p: DatabasePlace): string =>
  resolve(p.dataDir, p.ownerId, 'sqlite', `${p.name}.db`);

const SIDES = ['-wal', '-shm'];

const undo = async (done: [string, string][]) => {
  for (const [from, to] of done.reverse()) await rename(to, from).catch(() => undefined);
};

// The side files go first and the database file last, so a crash never leaves a file with no log.
const moveAll = async (from: string, to: string) => {
  const done: [string, string][] = [];
  try {
    for (const side of [...SIDES, '']) {
      if (!existsSync(from + side)) continue;
      await rename(from + side, to + side);
      done.push([from + side, to + side]);
    }
  } catch (err) {
    await undo(done);
    throw err;
  }
};

// Moves an old file to its new place once; when both exist, both are kept and the new one is used.
export const moveLegacyDatabase = async (
  p: DatabasePlace,
  log: (line: string) => void = (line) => void process.stderr.write(`${line}\n`)
): Promise<void> => {
  const file = databaseFile(p);
  const old = legacyDatabaseFile(p);
  if (!existsSync(old)) return;
  if (existsSync(file))
    return log(JSON.stringify({ level: 'warn', msg: 'old database file kept', old, used: file }));
  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await moveAll(old, file);
  } catch (err) {
    if (existsSync(file)) return;
    throw new SharedError(
      'UNAVAILABLE',
      `database ${p.ownerId}.${p.name}: cannot move ${old} to ${file}: ${(err as Error).message}`
    );
  }
  log(JSON.stringify({ level: 'info', msg: 'database file moved', from: old, to: file }));
};
