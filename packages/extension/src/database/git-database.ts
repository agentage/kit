// A local git database: the folder of the repos of this user, and the env to run git with. The cloud serves a
// remote over smart HTTP; here the package runs git in the folder itself, as a package with a git store does.
import { mkdirSync } from 'node:fs';
import { SharedError } from '../shared/shared-error.js';
import { type DatabaseMode, type GitFolder } from '../shared/shared.types.js';
import { gitAccessOf } from '../store/git-env.js';
import { type DatabasePlace, gitDir } from './database-path.js';
import { type DatabaseHandle } from './sqlite-database.js';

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

export const openGitDatabase = async (input: GitInput): Promise<DatabaseHandle> => {
  const git = gitFolderOf(input);
  // The handle has no SQL: the package runs git in the folder with that env.
  const noSql = () =>
    Promise.reject(
      new SharedError('NOT_ALLOWED', `database ${input.name}: git has no SQL, use git`)
    );
  return {
    mode: input.mode,
    all: noSql,
    get: noSql,
    run: noSql,
    batch: noSql,
    git,
    close: () => undefined,
  };
};
