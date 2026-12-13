import { currentActor } from '../auth/caller-scope.js';
import { readManifest } from '../manifest/read-manifest.js';
import { type Env } from '../runtime/build-info.js';
import { databaseModes } from '../shared/declared.js';
import { DB_MESSAGE, replyOf, type DbOp, type DbReply } from '../database/broker-protocol.js';
import { noAdmin } from '../database/database-path.js';
import { gitFoldersIn, localGitDatabase } from '../database/git-database.js';
import { SharedError } from '../shared/shared-error.js';
import {
  type Database,
  type DatabaseMode,
  type DatabaseProvider,
  type SqlParams,
  type SqlStep,
} from '../shared/shared.types.js';

// The fork IPC channel of this process to its daemon (process itself in a child).
export interface ParentChannel {
  send(message: unknown, callback?: (err: Error | null) => void): unknown;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  once(event: 'disconnect', listener: () => void): unknown;
}

// Above the daemon's own per-request limit: the daemon answers TIMEOUT first.
export const PARENT_WAIT_MS = 120_000;

interface Waiting {
  resolve(value: unknown): void;
  reject(err: Error): void;
  timer: NodeJS.Timeout;
}

type Body = { sql?: string; params?: SqlParams; steps?: SqlStep[] };

const gone = () => new SharedError('UNAVAILABLE', 'the daemon closed the database channel');

const settle = (waiting: Map<number, Waiting>, reply: DbReply): void => {
  const one = waiting.get(reply.id);
  if (!one) return;
  waiting.delete(reply.id);
  clearTimeout(one.timer);
  if (reply.ok) one.resolve(reply.value);
  else one.reject(new SharedError(reply.code, reply.message));
};

const callerOf = (channel: ParentChannel, waiting: Map<number, Waiting>, waitMs: number) => {
  let next = 0;
  return (name: string, op: DbOp, body: Body) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++next;
      const late = () => (
        waiting.delete(id),
        reject(new SharedError('TIMEOUT', `database ${name}: no answer in ${waitMs} ms`))
      );
      waiting.set(id, { resolve, reject, timer: setTimeout(late, waitMs) });
      channel.send({ type: DB_MESSAGE, id, name, op, ...body }, (err) => {
        if (err)
          settle(waiting, {
            type: DB_MESSAGE,
            id,
            ok: false,
            code: 'UNAVAILABLE',
            message: gone().message,
          });
      });
    });
};

type Call = ReturnType<typeof callerOf>;

// In runAs each call passes the checks of the scope first, as in the cloud (the daemon adds the user).
const checked =
  (call: Call): Call =>
  (name, op, body) => {
    const actor = currentActor();
    if (!actor) return call(name, op, body);
    const need = op === 'run' || op === 'batch' ? 'write' : 'read';
    return actor.token(need).then(() => call(name, op, body));
  };

const facade = (call: Call, name: string, mode: DatabaseMode): Database => ({
  mode,
  admin: noAdmin(name),
  all: async <Row>(sql: string, params?: SqlParams) =>
    (await call(name, 'all', { sql, params })) as Row[],
  get: async <Row>(sql: string, params?: SqlParams) =>
    (await call(name, 'get', { sql, params })) as Row | undefined,
  run: async (sql, params) =>
    (await call(name, 'run', { sql, params })) as { changes: number; lastInsertRowid: number },
  batch: async (steps) => void (await call(name, 'batch', { steps })),
});

// A sealed child has no node:sqlite: each call goes to the daemon, which owns the handle (D125.6).
export const parentDatabases = (
  channel: ParentChannel,
  modes: Readonly<Record<string, DatabaseMode>>,
  waitMs = PARENT_WAIT_MS
): DatabaseProvider => {
  const waiting = new Map<number, Waiting>();
  channel.on('message', (msg) => {
    const reply = replyOf(msg);
    if (reply) settle(waiting, reply);
  });
  channel.once('disconnect', () => {
    for (const [id] of waiting)
      settle(waiting, {
        type: DB_MESSAGE,
        id,
        ok: false,
        code: 'UNAVAILABLE',
        message: gone().message,
      });
  });
  const call = checked(callerOf(channel, waiting, waitMs));
  return (name) =>
    facade(call, name, Object.hasOwn(modes, name) ? (modes[name] ?? 'read') : 'read');
};

// The provider of a child of the daemon. A git database is the folder the daemon named: the child runs git
// there itself, and its SQL methods refuse. Every other name goes through the channel.
export const childDatabases = (
  channel: ParentChannel,
  modes: Readonly<Record<string, DatabaseMode>>,
  git: Readonly<Record<string, string>>
): DatabaseProvider => {
  const sql = parentDatabases(channel, modes);
  return (name) => {
    // The daemon names own git databases only: a handle of that folder is own, and nothing else.
    const folder = Object.hasOwn(git, name) && modes[name] === 'own' ? git[name] : undefined;
    if (!folder) return sql(name);
    const { git: folderOf, ...db } = localGitDatabase(folder, name);
    // Checked at each read, as on a local stack: a handle taken before runAs is refused inside it.
    return Object.defineProperty(db, 'git', {
      enumerable: true,
      get: () => {
        if (!currentActor()) return folderOf;
        throw new SharedError(
          'NOT_ALLOWED',
          `database ${name}: a git database is not served in runAs`
        );
      },
    }) as Database;
  };
};

// None without an IPC channel (the one container).
export const daemonDatabases = async (env: Env): Promise<DatabaseProvider | undefined> => {
  if (!process.send) return undefined;
  const pkg = await readManifest(env['AGENTAGE_EXTENSION_DIR'] || process.cwd());
  return childDatabases(process as ParentChannel, databaseModes(pkg.agentage), gitFoldersIn(env));
};
