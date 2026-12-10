import { type DatabaseTarget } from '../shared/resolve-shared.js';
import { SharedError } from '../shared/shared-error.js';
import {
  type Database,
  type DatabaseMode,
  type DatabaseProvider,
  type GitFolder,
  type SqlParams,
} from '../shared/shared.types.js';
import { noAdmin } from './database-path.js';
import { gitFolderOf } from './git-database.js';
import { openDatabase, type OpenDatabaseInput } from './open-database.js';
import { type DatabaseHandle } from './sqlite-database.js';

export interface LocalDatabasesInput {
  // The machine's data folder; left out, ctx.db() throws UNAVAILABLE.
  dataDir?: string;
  // Each owner's package folder by id, the running extension's own among them.
  owners: Readonly<Record<string, string>>;
  // By the name ctx.db() takes (resolveShared's databases).
  targets: Readonly<Record<string, DatabaseTarget>>;
  open?: (input: OpenDatabaseInput) => Promise<DatabaseHandle>;
}

export interface LocalDatabases {
  provider: DatabaseProvider;
  // Closes every handle opened so far; a failed open is skipped.
  close(): Promise<void>;
}

// Opens on the first call: ctx.db(name) is sync, a file open and its migrations are not. The git access of a
// git database is there at once: the package runs git before any other call.
export const lazyDatabase = (
  mode: DatabaseMode,
  handle: () => Promise<DatabaseHandle>,
  git?: GitFolder
): Database => ({
  mode,
  admin: noAdmin(),
  ...(git && { git }),
  all: async <Row>(sql: string, params?: SqlParams) => (await handle()).all<Row>(sql, params),
  get: async <Row>(sql: string, params?: SqlParams) => (await handle()).get<Row>(sql, params),
  run: async (sql, params) => (await handle()).run(sql, params),
  batch: async (steps) => (await handle()).batch(steps),
});

const unavailable = (name: string, why: string) =>
  new SharedError('UNAVAILABLE', `database ${name}: ${why}`);

const inputOf = (i: LocalDatabasesInput, name: string): OpenDatabaseInput => {
  const target = i.targets[name];
  if (!target) throw unavailable(name, 'this host resolved no owner for it');
  if (i.dataDir === undefined) throw unavailable(name, 'this host passes no data dir');
  // A used git database would be the folder of another owner: not served here for now.
  if (target.type === 'git' && name.includes('.'))
    throw unavailable(name, 'a used git database is not served on this host for now');
  const ownerDir = i.owners[target.owner];
  if (!ownerDir) throw unavailable(name, `${target.owner} is not installed`);
  return {
    dataDir: i.dataDir,
    ownerId: target.owner,
    ownerDir,
    name: target.name,
    mode: target.mode,
    ...(target.type !== undefined && target.type !== 'sqlite' && { type: target.type }),
  };
};

// The provider of a process that opens files itself: the cli, a test, never a sealed child.
export const localDatabases = (i: LocalDatabasesInput): LocalDatabases => {
  const open = i.open ?? openDatabase;
  const opening = new Map<string, Promise<DatabaseHandle>>();
  const facades = new Map<string, Database>();
  const provider: DatabaseProvider = (name) => {
    const found = facades.get(name);
    if (found) return found;
    const input = inputOf(i, name);
    const handle = () => {
      const started = opening.get(name) ?? open(input);
      opening.set(name, started);
      return started;
    };
    // A git database is a folder: ctx.db() makes it, so the package can run git at once.
    const facade = lazyDatabase(
      input.mode,
      handle,
      input.type === 'git' ? gitFolderOf(input) : undefined
    );
    facades.set(name, facade);
    return facade;
  };
  const close = async () => {
    const settled = await Promise.allSettled(opening.values());
    for (const one of settled) if (one.status === 'fulfilled') one.value.close();
  };
  return { provider, close };
};
