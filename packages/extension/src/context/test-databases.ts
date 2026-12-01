import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lazyDatabase, type LocalDatabases } from '../database/local-databases.js';
import { openDatabase } from '../database/open-database.js';
import { type DatabaseHandle } from '../database/sqlite-database.js';
import { parseQualifiedKey } from '../manifest/qualified-key.js';
import { databaseModes, type Agentage } from '../shared/declared.js';
import { type Database } from '../shared/shared.types.js';

export interface TestDatabaseOptions {
  // The package whose migrations/sqlite/<name>/ an own database runs; the working folder by default.
  dir?: string;
  // A used owner's package folder by id: its migrations run first; left out, the database starts empty.
  owners?: Readonly<Record<string, string>>;
}

const lazyTempDir = (): (() => string) => {
  let dir: string | undefined;
  return () => (dir ??= mkdtempSync(join(tmpdir(), 'agentage-db-')));
};

const ownerOf = (id: string, name: string) =>
  name.includes('.') ? parseQualifiedKey(name) : { owner: id, key: name };

// Each name a throwaway file the test may write: it reports the declared mode, it does not enforce it.
export const testDatabases = (
  id: string,
  agentage: Agentage | undefined,
  options: TestDatabaseOptions = {}
): LocalDatabases => {
  const dataDir = lazyTempDir();
  const opened: Promise<DatabaseHandle>[] = [];
  const facades = new Map<string, Database>();
  const create = (name: string): Database => {
    const { owner, key } = ownerOf(id, name);
    const ownerDir =
      owner === id ? (options.dir ?? process.cwd()) : (options.owners?.[owner] ?? dataDir());
    let handle: Promise<DatabaseHandle> | undefined;
    const open = () => {
      if (handle) return handle;
      handle = openDatabase({
        dataDir: dataDir(),
        ownerId: owner,
        ownerDir,
        name: key,
        mode: 'own',
      });
      opened.push(handle);
      return handle;
    };
    return lazyDatabase((agentage && databaseModes(agentage)[name]) ?? 'own', open);
  };
  const provider = (name: string): Database => {
    const found = facades.get(name) ?? create(name);
    facades.set(name, found);
    return found;
  };
  const close = async () => {
    for (const one of await Promise.allSettled(opened))
      if (one.status === 'fulfilled') one.value.close();
  };
  return { provider, close };
};
