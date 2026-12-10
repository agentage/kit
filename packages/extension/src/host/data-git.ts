import { noAdmin, repoName } from '../database/database-path.js';
import { SharedError } from '../shared/shared-error.js';
import { type Database, type GitRemote } from '../shared/shared.types.js';

// A git database of the cloud: the caller's one repo over smart HTTP; git or isomorphic-git does the rest.
// Its named repos (one for each set of data of the user) have a URL each, a list and a drop.
export const gitDatabase = (
  base: string,
  name: string,
  headers: () => Record<string, string>,
  admin: Database['admin'] = noAdmin(name),
  named?: Pick<GitRemote, 'repos' | 'drop'>
): Database => {
  const noSql = () =>
    Promise.reject(new SharedError('NOT_ALLOWED', `database ${name}: git has no SQL, use remote`));
  const at = `${base}/v1/git/${encodeURIComponent(name)}`;
  const remote: GitRemote = {
    url: `${at}/repo.git`,
    headers,
    ...(named && {
      ...named,
      repo: (repo: string) => `${at}/${encodeURIComponent(repoName(repo))}/repo.git`,
    }),
  };
  return {
    mode: 'own',
    all: noSql,
    get: noSql,
    run: noSql,
    batch: noSql,
    admin,
    remote,
  };
};
