// ctx.db() of a container on a local stack (`agentage extension up --docker`, the local app host): the files of each
// user under <dir>/<sub>/<id>/ (and the one <dir>/_global file of a system extension), the user read from the verified token of the request at each call,
// or in ctx.runAs the runAs user after a token for the verb of the call. No data service.
import { currentActor, currentCaller } from '../auth/caller-scope.js';
import { daemonOpenInput } from '../database/daemon-open.js';
import { noAdmin } from '../database/database-path.js';
import { gitFolderOf } from '../database/git-database.js';
import { openDatabase, type OpenDatabaseInput } from '../database/open-database.js';
import { type DatabaseHandle } from '../database/sqlite-database.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { readManifest } from '../manifest/read-manifest.js';
import { type Env } from '../runtime/build-info.js';
import { databaseTypeOf, isGlobalDatabase, isSystemExtension, ownKey } from '../shared/declared.js';
import { SharedError, type SharedErrorCode } from '../shared/shared-error.js';
import { type Database, type DatabaseProvider, type SqlParams } from '../shared/shared.types.js';
import { DATA_ENV, LOCAL_DB_ENV } from './data-env.js';

export interface CallerDatabasesInput {
  dir: string;
  ownerDir: string;
  // false: a postgres database is UNAVAILABLE in this process (another part serves it).
  postgres: boolean;
  open?: (input: OpenDatabaseInput) => Promise<DatabaseHandle>;
}

const fault = (code: SharedErrorCode, name: string, why: string) =>
  new SharedError(code, `database ${name}: ${why}`);

// The cloud's rule: an own user database, or a global sqlite one of a system extension, with the same refusals.
const typeOf = (pkg: ExtensionPackage, name: string, postgres: boolean) => {
  if (name.includes('.'))
    throw fault('UNDECLARED', name, 'a shared database is not served in the cloud yet');
  const entry = ownKey(pkg.agentage.databases, name);
  if (!entry) throw fault('UNDECLARED', name, `${pkg.agentage.id} declares no such database`);
  const type = databaseTypeOf(entry, 'cloud');
  // The cloud serves a global sqlite database of a system extension only.
  if (isGlobalDatabase(entry) && (!isSystemExtension(pkg.agentage) || type !== 'sqlite'))
    throw fault(
      'UNDECLARED',
      name,
      'only a global sqlite database of a system extension is served'
    );
  if (isGlobalDatabase(entry)) return 'global' as const;
  if (type === 'postgres' && !postgres)
    throw fault('UNAVAILABLE', name, 'on this local stack another part serves postgres');
  return type;
};

// The same refusal as the cloud: a call with no verified user has no folder.
const userOf = (name: string): string => {
  if (currentActor()) throw fault('NOT_ALLOWED', name, 'a git database is not served in runAs');
  const sub = currentCaller()?.sub;
  if (!sub)
    throw fault('NO_CALLER', name, 'ctx.db() needs a user request; a worker needs ctx.runAs');
  return sub;
};

// In runAs the dev issuer mints a token as auth does (the grant is checked there); its user is the folder.
const sqlUserOf = async (name: string, access: 'read' | 'write'): Promise<string> => {
  const actor = currentActor();
  if (!actor) return userOf(name);
  await actor.token(access);
  return actor.sub;
};

export const callerDatabases = (
  pkg: ExtensionPackage,
  i: CallerDatabasesInput
): DatabaseProvider => {
  const open = i.open ?? openDatabase;
  const opened = new Map<string, Promise<DatabaseHandle>>();
  const target = (name: string, type: 'sqlite' | 'postgres' | 'git') => ({
    owner: pkg.agentage.id,
    name,
    mode: 'own' as const,
    ownerDir: i.ownerDir,
    ...(type !== 'sqlite' && { type }),
  });
  // One handle for each user and name; a failed open is tried again on the next call.
  const handle = async (name: string, type: 'sqlite' | 'postgres', access: 'read' | 'write') => {
    const user = await sqlUserOf(name, access);
    const key = `${user}\u0000${name}`;
    const found = opened.get(key);
    if (found) return found;
    const started = open(daemonOpenInput(i.dir, target(name, type), user));
    opened.set(key, started);
    started.catch(() => opened.delete(key));
    return started;
  };
  const sql = (name: string, type: 'sqlite' | 'postgres'): Database => ({
    mode: 'own',
    admin: noAdmin(name),
    all: async <Row>(text: string, params?: SqlParams) =>
      (await handle(name, type, 'read')).all<Row>(text, params),
    get: async <Row>(text: string, params?: SqlParams) =>
      (await handle(name, type, 'read')).get<Row>(text, params),
    run: async (text, params) => (await handle(name, type, 'write')).run(text, params),
    batch: async (steps) => (await handle(name, type, 'write')).batch(steps),
  });
  const noSql = (name: string) => () =>
    Promise.reject(fault('NOT_ALLOWED', name, 'git has no SQL, use git'));
  // The folder of the user of this request, read each time `git` is read.
  const git = (name: string): Database => ({
    mode: 'own',
    admin: noAdmin(name),
    get git() {
      return gitFolderOf({
        dataDir: i.dir,
        ownerId: pkg.agentage.id,
        name,
        mode: 'own',
        user: userOf(name),
      });
    },
    all: noSql(name),
    get: noSql(name),
    run: noSql(name),
    batch: noSql(name),
  });
  // The one _global file of a global database, for every caller and with no caller.
  const globals = new Map<string, Promise<DatabaseHandle>>();
  const globalOf = (name: string): Database => {
    const opened = () => {
      const found = globals.get(name);
      if (found) return found;
      const started = open(daemonOpenInput(i.dir, { ...target(name, 'sqlite'), global: true }));
      globals.set(name, started);
      started.catch(() => globals.delete(name));
      return started;
    };
    return {
      mode: 'own',
      admin: noAdmin(name),
      all: async <Row>(text: string, params?: SqlParams) => (await opened()).all<Row>(text, params),
      get: async <Row>(text: string, params?: SqlParams) => (await opened()).get<Row>(text, params),
      run: async (text, params) => (await opened()).run(text, params),
      batch: async (steps) => (await opened()).batch(steps),
    };
  };
  return (name) => {
    const type = typeOf(pkg, name, i.postgres);
    if (type === 'global') return globalOf(name);
    return type === 'git' ? git(name) : sql(name, type);
  };
};

// Only beside the http dev issuer of a local stack: a cloud part (https issuer, or the data env) never starts with it.
export const localCallerDatabases = async (env: Env): Promise<DatabaseProvider | undefined> => {
  const dir = env[LOCAL_DB_ENV.dir];
  if (!dir) return undefined;
  if (env[DATA_ENV.url] || env[DATA_ENV.keyFile])
    throw new Error(`${LOCAL_DB_ENV.dir} and the data service env are never set together`);
  if (!/^http:\/\/[^/]+$/.test(env['AGENTAGE_ISSUER'] ?? ''))
    throw new Error(`${LOCAL_DB_ENV.dir} needs the http dev issuer of a local stack`);
  if (!dir.startsWith('/')) throw new Error(`${LOCAL_DB_ENV.dir}: not an absolute path`);
  const ownerDir = env['AGENTAGE_EXTENSION_DIR'] || process.cwd();
  const postgres = env[LOCAL_DB_ENV.postgres] === 'on';
  return callerDatabases(await readManifest(ownerDir), { dir, ownerDir, postgres });
};
