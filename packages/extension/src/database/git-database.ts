// A local git database: the folder of the repos of this user, and the env to run git with. The cloud serves a
// remote over smart HTTP; here the package runs git in the folder itself, as a package with a git store does.
import { mkdirSync } from 'node:fs';
import { SharedError } from '../shared/shared-error.js';
import { type Database, type DatabaseMode, type GitFolder } from '../shared/shared.types.js';
import { gitAccessOf } from '../store/git-env.js';
import { type DatabasePlace, gitDir, noAdmin } from './database-path.js';
import { type DatabaseHandle } from './sqlite-database.js';

// The env contract of a child of the daemon: the host names the folder of each git database by the name
// ctx.db() takes (child-env.ts); the child reads it (ipc-databases.ts).
export const GIT_FOLDERS_ENV = 'AGENTAGE_GIT_FOLDERS';

export const gitFoldersIn = (
  env: Readonly<Record<string, string | undefined>>
): Record<string, string> => {
  try {
    const read = JSON.parse(env[GIT_FOLDERS_ENV] ?? '{}') as unknown;
    if (!read || typeof read !== 'object' || Array.isArray(read)) return {};
    return Object.fromEntries(
      Object.entries(read).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    );
  } catch {
    return {};
  }
};

export interface GitInput extends DatabasePlace {
  mode: DatabaseMode;
}

// The folder of an own git database, made now: the package runs git there before any other call. A used one
// is the folder of another owner, which this host does not serve for now.
export const gitFolderOf = (input: GitInput): GitFolder => {
  if (input.mode !== 'own')
    throw new SharedError(
      'UNAVAILABLE',
      `database ${input.name}: a used git database is not served on this host for now`
    );
  const dir = gitDir(input);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return gitAccessOf(dir);
};

// The handle has no SQL: the package runs git in the folder with that env.
const refusing = (name: string, git: GitFolder): Database => {
  const noSql = () =>
    Promise.reject(new SharedError('NOT_ALLOWED', `database ${name}: git has no SQL, use git`));
  return {
    mode: 'own',
    admin: noAdmin(name),
    all: noSql,
    get: noSql,
    run: noSql,
    batch: noSql,
    git,
  };
};

export const openGitDatabase = async (input: GitInput): Promise<DatabaseHandle> => ({
  ...refusing(input.name, gitFolderOf(input)),
  close: () => undefined,
});

// The handle of a folder that exists: the daemon made it and named it in the env of a sealed child.
export const localGitDatabase = (dir: string, name: string): Database =>
  refusing(name, gitAccessOf(dir));
