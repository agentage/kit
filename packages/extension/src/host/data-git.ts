import { noAdmin } from '../database/database-path.js';
import { SharedError } from '../shared/shared-error.js';
import { type Database } from '../shared/shared.types.js';

// A git database of the cloud: the caller's one repo over smart HTTP; git or isomorphic-git does the rest.
export const gitDatabase = (
  base: string,
  name: string,
  headers: () => Record<string, string>,
  admin: Database['admin'] = noAdmin(name)
): Database => {
  const noSql = () =>
    Promise.reject(new SharedError('NOT_ALLOWED', `database ${name}: git has no SQL, use remote`));
  const url = `${base}/v1/git/${encodeURIComponent(name)}/repo.git`;
  return {
    mode: 'own',
    all: noSql,
    get: noSql,
    run: noSql,
    batch: noSql,
    admin,
    remote: { url, headers },
  };
};
