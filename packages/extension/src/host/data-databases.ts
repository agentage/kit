import { readFile } from 'node:fs/promises';
import { currentAgcid } from '../agcid/current.js';
import { AGCID_HEADER } from '../agcid/header.js';
import { currentActor, currentBearer } from '../auth/caller-scope.js';
import { type DbOp } from '../database/broker-protocol.js';
import { repoName } from '../database/database-path.js';
import { REQUEST_CAPS } from '../database/db-run.js';
import { decodeReply, encodeValue } from '../database/value-encoding.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { readManifest } from '../manifest/read-manifest.js';
import { type Env } from '../runtime/build-info.js';
import { databaseTypeOf, isGlobalDatabase, isSystemExtension, ownKey } from '../shared/declared.js';
import { SharedError, type SharedErrorCode } from '../shared/shared-error.js';
import {
  type Database,
  type DatabaseProvider,
  type SqlParams,
  type SqlStep,
} from '../shared/shared.types.js';
import { DATA_ENV } from './data-env.js';
import { gitDatabase } from './data-git.js';
import { daemonDatabases } from './ipc-databases.js';
import { localCallerDatabases } from './caller-databases.js';

export { DATA_ENV };
export const SERVICE_HEADER = 'x-agentage-service';
// Above the service's 30 s SQLite call: the service answers first.
export const DATA_WAIT_MS = 60_000;

export interface DataTarget {
  url: string;
  // The service key: never in a message; only a git remote's headers() hand it to the git client.
  key: string;
  waitMs?: number;
  fetch?: typeof fetch;
}

type WireBody = { sql?: string; params?: unknown; steps?: unknown[] };

const fault = (code: SharedErrorCode, name: string, why: string) =>
  new SharedError(code, `database ${name}: ${why}`);

// Each wire code to the code of the local handle; any other answer is UNAVAILABLE.
const KEPT = 'UNDECLARED BAD_NAME BAD_SQL NO_TRANSACTION NOT_ALLOWED READ_ONLY QUOTA BUSY';
const BY_WIRE = new Map<unknown, string>([
  ...[...KEPT.split(' '), 'TOO_LARGE', 'UNAUTHORIZED', 'FORBIDDEN'].map((c) => [c, c] as const),
  ['VALIDATION_ERROR', 'INVALID'],
  ['NOT_FOUND', 'UNDECLARED'],
  ['PAYLOAD_TOO_LARGE', 'TOO_LARGE'],
  ['RATE_LIMITED', 'BUSY'],
]);
const codeOf = (wire: unknown) => (BY_WIRE.get(wire) ?? 'UNAVAILABLE') as SharedErrorCode;

const paramsOf = (params?: SqlParams) =>
  params === undefined ? {} : { params: encodeValue(params) };
const stepOf = (step: SqlStep) => ({ sql: step.sql, ...paramsOf(step.params) });
const countOf = (params: unknown) => (params ? Object.keys(params).length : 0);

// The service's caps, checked before a byte is sent.
const checkedText = (name: string, body: WireBody & { op: DbOp }): string => {
  const { maxSteps, maxParams, maxBytes } = REQUEST_CAPS;
  const steps = (body.steps ?? []) as WireBody[];
  if (steps.length > maxSteps) throw fault('TOO_LARGE', name, `over ${maxSteps} steps`);
  if ([body, ...steps].some((s) => countOf(s.params) > maxParams))
    throw fault('TOO_LARGE', name, `over ${maxParams} params`);
  const text = JSON.stringify(body);
  if (Buffer.byteLength(text) > maxBytes) throw fault('TOO_LARGE', name, `over ${maxBytes} bytes`);
  return text;
};

const NO_CALLER_WHY = 'ctx.db() needs a user request; a worker needs ctx.runAs';

const headersOf = (key: string, bearer?: string): Record<string, string> => {
  const agcid = currentAgcid();
  return {
    [SERVICE_HEADER]: key,
    ...(bearer && { authorization: `Bearer ${bearer}` }),
    ...(agcid && { [AGCID_HEADER]: agcid }),
  };
};

// The bearer of the request in scope, read at each call: a handle made in create() serves every user.
// A global database goes to the system door of the service: the key and no bearer, with or without a caller.
// In runAs only SQL calls get a token: a git remote would hand it to the code of the extension.
const identityOf = (key: string, name: string, global = false): Record<string, string> => {
  if (global) return headersOf(key);
  if (currentActor())
    throw fault('NOT_ALLOWED', name, 'a git database and admin() are not served in runAs');
  const bearer = currentBearer();
  if (!bearer) throw fault('NO_CALLER', name, NO_CALLER_WHY);
  return headersOf(key, bearer);
};

// A SQL call: the same, or in runAs the token of its user for the verb the service asks of the op.
const sqlIdentityOf = async (
  key: string,
  name: string,
  op: DbOp,
  global: boolean,
  door?: WireDoor
) => {
  const actor = currentActor();
  if (!actor || global || door) return identityOf(key, name, global);
  return headersOf(key, await actor.token(op === 'run' || op === 'batch' ? 'write' : 'read'));
};

const isTimeout = (err: unknown) => err instanceof DOMException && err.name === 'TimeoutError';

// A read is tried once more on a connection error; a write never (it may have run); a timeout never.
const reach = async (t: DataTarget, name: string, op: DbOp, url: string, init: RequestInit) => {
  const waitMs = t.waitMs ?? DATA_WAIT_MS;
  for (let tries = op === 'all' || op === 'get' ? 2 : 1; ;) {
    try {
      return await (t.fetch ?? fetch)(url, { ...init, signal: AbortSignal.timeout(waitMs) });
    } catch (err) {
      if (isTimeout(err)) throw fault('TIMEOUT', name, `no answer in ${waitMs} ms`);
      if (--tries === 0) throw fault('UNAVAILABLE', name, 'the data service is not reachable');
    }
  }
};

type Envelope = { success?: unknown; data?: unknown; error?: Record<string, unknown> };

const answerOf = async (name: string, res: Response): Promise<unknown> => {
  const body = (await res.json().catch(() => ({}))) as Envelope;
  if (res.ok && body.success === true) return decodeReply(body.data);
  const { code, message } = body.error ?? {};
  const why = typeof message === 'string' ? message : `the data service answered ${res.status}`;
  throw fault(codeOf(code), name, why);
};

// The admin door of the data service (its doors.ts): a reason for the record, and the one user it is for.
type WireDoor = { reason: string; user: string };
// The rules of the service, checked here too: fetch refuses a header value with a character outside
// Latin-1, and that would look like a service that cannot be reached.
const REASON = /^[\x20-\x7e]{1,200}$/;
const USER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const doorOf = (name: string, reason: string, user: string): WireDoor => {
  if (!REASON.test(reason))
    throw fault('INVALID', name, 'admin needs a reason of 1 to 200 printable ASCII characters');
  if (!USER_ID.test(user))
    throw fault(
      'INVALID',
      name,
      'admin needs one user id: a letter or a digit, then letters, digits, _ or -'
    );
  return { reason, user };
};
const ADMIN = { reason: 'x-agentage-admin-reason', user: 'x-agentage-admin-user' };
const doorHeaders = (door?: WireDoor): Record<string, string> =>
  door ? { [ADMIN.reason]: door.reason, [ADMIN.user]: door.user } : {};

const callOf =
  (t: DataTarget, door?: WireDoor, global = false) =>
  async (name: string, op: DbOp, body: WireBody) => {
    const headers = {
      'content-type': 'application/json',
      ...(await sqlIdentityOf(t.key, name, op, global, door)),
      ...doorHeaders(door),
    };
    const text = checkedText(name, { op, ...body });
    const res = await reach(t, name, op, `${t.url}/v1/db/${encodeURIComponent(name)}/sql`, {
      method: 'POST',
      headers,
      body: text,
      redirect: 'error',
    });
    return answerOf(name, res);
  };

// The JSON routes of a git database (docs/data-service.md, Git): the list of its named repos, a read,
// and the drop of one, a write. The same rule as above for a second try.
const gitRequest = (t: DataTarget, name: string, door?: WireDoor) => {
  const at = `${t.url}/v1/git/${encodeURIComponent(name)}`;
  const call = async (route: string, op: 'get' | 'run', method: 'GET' | 'DELETE') => {
    const res = await reach(t, name, op, `${at}${route}`, {
      method,
      headers: { ...identityOf(t.key, name), ...doorHeaders(door) },
      redirect: 'error',
    });
    if (res.status === 204) return void (await res.text());
    return answerOf(name, res);
  };
  return {
    repos: async () => (await call('', 'get', 'GET')) as string[],
    drop: async (repo: string) =>
      void (await call(`/${encodeURIComponent(repoName(repo))}`, 'run', 'DELETE')),
  };
};

type Call = ReturnType<typeof callOf>;
type Ran = Awaited<ReturnType<Database['run']>>;
// Postgres answers { changes } only: 0 keeps the one type; RETURNING gives the id.
const ranOf = (answer: unknown): Ran =>
  ({ lastInsertRowid: 0, ...(answer as Partial<Ran>) }) as Ran;

const facade = (call: Call, name: string, admin: Database['admin']): Database => ({
  mode: 'own',
  admin,
  all: async <Row>(sql: string, params?: SqlParams) =>
    (await call(name, 'all', { sql, ...paramsOf(params) })) as Row[],
  get: async <Row>(sql: string, params?: SqlParams) =>
    ((await call(name, 'get', { sql, ...paramsOf(params) })) ?? undefined) as Row | undefined,
  run: async (sql, params) => ranOf(await call(name, 'run', { sql, ...paramsOf(params) })),
  batch: async (steps) => void (await call(name, 'batch', { steps: steps.map(stepOf) })),
});

// The service serves an own user database, and a global sqlite one of a system extension: the rest is refused.
const ownType = (pkg: ExtensionPackage, name: string) => {
  if (name.includes('.'))
    throw fault('UNDECLARED', name, 'a shared database is not served in the cloud yet');
  const entry = ownKey(pkg.agentage.databases, name);
  if (!entry) throw fault('UNDECLARED', name, `${pkg.agentage.id} declares no such database`);
  const type = databaseTypeOf(entry, 'cloud');
  if (!isGlobalDatabase(entry)) return type;
  if (!isSystemExtension(pkg.agentage) || type !== 'sqlite')
    throw fault(
      'UNDECLARED',
      name,
      'only a global sqlite database of a system extension is served'
    );
  return 'global' as const;
};

// ctx.db() of a cloud part: each call goes to the data service of its app host over HTTP.
export const dataDatabases = (pkg: ExtensionPackage, target: DataTarget): DatabaseProvider => {
  // admin() is the same database with the door headers on each call, or on the git remote of the caller.
  const handle = (name: string, door?: WireDoor): Database => {
    const admin: Database['admin'] = (reason, { user }) => handle(name, doorOf(name, reason, user));
    const headers = () => ({ ...identityOf(target.key, name), ...doorHeaders(door) });
    return ownType(pkg, name) === 'git'
      ? gitDatabase(target.url, name, headers, admin, gitRequest(target, name, door))
      : facade(callOf(target, door), name, admin);
  };
  // One set of rows for all users, with no admin door.
  const global = (name: string): Database => {
    const shut = (): never => {
      throw fault('FORBIDDEN', name, 'a global database has no admin door');
    };
    return facade(callOf(target, undefined, true), name, shut);
  };
  return (name) => (ownType(pkg, name) === 'global' ? global(name) : handle(name));
};

// The service key of a file the name of which every error says; the value is never in a message.
export const dataKeyIn = async (file: string, name: string = DATA_ENV.keyFile): Promise<string> => {
  const text = await readFile(file, 'utf8').catch(() => {
    throw new Error(`${name}: the key file cannot be read`);
  });
  if (!/^[0-9a-f]{32,256}$/.test(text.trim()))
    throw new Error(`${name}: the key is not 32 to 256 hex`);
  return text.trim();
};

export const dataUrlOf = (url: string): string => {
  if (!/^https?:\/\/[^/]/.test(url)) throw new Error(`${DATA_ENV.url}: not an http(s) URL`);
  return url.replace(/\/+$/, '');
};

// None when neither data env is set (today's behaviour); one of the two alone stops the start.
export const cloudDatabases = async (env: Env): Promise<DatabaseProvider | undefined> => {
  const [url, file] = [env[DATA_ENV.url], env[DATA_ENV.keyFile]];
  if (!url && !file) return undefined;
  if (!url || !file)
    throw new Error(`${DATA_ENV.url} and ${DATA_ENV.keyFile} are set together or not at all`);
  const pkg = await readManifest(env['AGENTAGE_EXTENSION_DIR'] || process.cwd());
  return dataDatabases(pkg, { url: dataUrlOf(url), key: await dataKeyIn(file) });
};

// A part image: the files of each caller on a local stack, else HTTP when the data env is set, else none.
export const partDatabases = async (env: Env): Promise<DatabaseProvider | undefined> =>
  (await localCallerDatabases(env)) ?? cloudDatabases(env);

// The same, else IPC in a child of the daemon, else none (ctx.db() says why).
export const hostDatabases = async (env: Env): Promise<DatabaseProvider | undefined> =>
  (await partDatabases(env)) ?? daemonDatabases(env);
