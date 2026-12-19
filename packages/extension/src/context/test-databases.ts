import { lazyDatabase, type LocalDatabases } from '../database/local-databases.js';
import { gitFolderOf } from '../database/git-database.js';
import { openDatabase } from '../database/open-database.js';
import { type PgliteHandle } from '../database/pglite-database.js';
import { type DatabaseHandle } from '../database/sqlite-database.js';
import { parseQualifiedKey } from '../manifest/qualified-key.js';
import { databaseModes, databaseTypeOf, type Agentage } from '../shared/declared.js';
import { type Database } from '../shared/shared.types.js';
import { makeTempFolder, removeTempFolder } from './test-temp-folders.js';

export interface TestDatabaseOptions {
  // The package whose migrations/sqlite/<name>/ an own database runs; the working folder by default.
  dir?: string;
  // A used owner's package folder by id: its migrations run first; left out, the database starts empty.
  owners?: Readonly<Record<string, string>>;
}

const lazyTempDir = () => {
  let dir: string | undefined;
  return {
    get: () => (dir ??= makeTempFolder('agentage-db-')),
    remove: () => {
      if (dir) removeTempFolder(dir);
    },
  };
};

const ownerOf = (id: string, name: string) =>
  name.includes('.') ? parseQualifiedKey(name) : { owner: id, key: name };

// Each name a database of its declared engine that the test may write: it reports the declared mode, it does
// not enforce it. A used one is a throwaway sqlite file.
export const testDatabases = (
  id: string,
  agentage: Agentage | undefined,
  options: TestDatabaseOptions = {}
): LocalDatabases => {
  const temp = lazyTempDir();
  const dataDir = temp.get;
  const opened: Promise<DatabaseHandle>[] = [];
  const facades = new Map<string, Database>();
  const create = (name: string): Database => {
    const { owner, key } = ownerOf(id, name);
    const ownerDir =
      owner === id ? (options.dir ?? process.cwd()) : (options.owners?.[owner] ?? dataDir());
    // An own database opens with its declared engine, as on the cli; a used one starts empty, as a sqlite file.
    const type =
      owner === id ? databaseTypeOf(agentage?.databases?.[key] ?? {}, 'local') : 'sqlite';
    const input = {
      dataDir: dataDir(),
      ownerId: owner,
      ownerDir,
      name: key,
      mode: 'own' as const,
      ...(type !== 'sqlite' && { type }),
    };
    let handle: Promise<DatabaseHandle> | undefined;
    const open = () => {
      if (handle) return handle;
      handle = openDatabase(input);
      opened.push(handle);
      return handle;
    };
    return lazyDatabase(
      (agentage && databaseModes(agentage)[name]) ?? 'own',
      open,
      type === 'git' ? gitFolderOf(input) : undefined
    );
  };
  const provider = (name: string): Database => {
    const found = facades.get(name) ?? create(name);
    facades.set(name, found);
    return found;
  };
  const close = async () => {
    const handles = (await Promise.allSettled(opened)).flatMap((one) =>
      one.status === 'fulfilled' ? [one.value] : []
    );
    for (const handle of handles) handle.close();
    // A PGlite handle only starts its end: the folder goes once `closed` did.
    for (const handle of handles) if ('closed' in handle) await (handle as PgliteHandle).closed;
    temp.remove();
  };
  return { provider, close };
};
