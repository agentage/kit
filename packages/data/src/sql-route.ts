import { type Request, type RequestHandler, type Response } from 'express';
import * as kit from '@agentage/extension/internal';
import { admitBody, type BodyBudget, closeUnread } from './body-budget.js';
import { type DataFile } from './data-file.js';
import { keyOf, type KeyRing, requireKey } from './keys.js';
import { holdSlot, inFlight, jsonBody, SERVICE_LIMITS, sqlCallOf } from './limits.js';
import { type SqlitePool } from './sqlite-pool.js';
import { assertPlainDir } from './migration-store.js';
import { globalSqlitePath, migrationsPath, sqlitePath } from './sqlite-path.js';
import { type ReplyGate, sendValue } from './reply-gate.js';
import { type UserTokenDeps } from './user-token.js';
import { type AuditStore, writeAudit } from './audit.js';
import { type Door, doorOfResponse, requireDoor } from './doors.js';

export type SqlDeps = {
  dataDir: string;
  file: DataFile;
  ring: KeyRing;
  tokens: UserTokenDeps;
  pool: SqlitePool;
  fileBytes: number;
  // The request bytes in flight, and how long one body may take to arrive.
  budget: BodyBudget;
  bodyMs: number;
  replies: ReplyGate;
  // The SQLite authorizer and the length limit: with no one of them the service does not serve.
  guards: () => Promise<boolean>;
  // The postgres handler (pg-route.ts): it answers a postgres name and passes any other on.
  postgres?: RequestHandler;
  audit: AuditStore;
  log: kit.Log;
};

type WireCode = Parameters<typeof kit.fail>[0];
const BY_CODE: Partial<Record<kit.SharedErrorCode, WireCode>> = {
  BAD_SQL: 'VALIDATION_ERROR',
  NO_TRANSACTION: 'VALIDATION_ERROR',
  BAD_NAME: 'VALIDATION_ERROR',
  NOT_ALLOWED: 'FORBIDDEN',
  READ_ONLY: 'FORBIDDEN',
  TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  BUSY: 'RATE_LIMITED',
  // The kit has no 507: QUOTA goes out as a 413 with its own code.
  QUOTA: 'PAYLOAD_TOO_LARGE',
  UNDECLARED: 'NOT_FOUND',
};

// The kit envelope has no 504 and no own code on a 5xx: TIMEOUT goes out as UNAVAILABLE.
export const failOf = ({ code, message }: { code: kit.SharedErrorCode; message: string }) => {
  const wire = BY_CODE[code];
  return wire ? kit.fail(wire, message, { code }) : kit.fail('UNAVAILABLE', message);
};

// The host kind whose engine counts here.
const HOST = { kind: 'cloud' } as const;

const undeclared = (name: string, why: string) =>
  kit.fail('NOT_FOUND', `database ${name}: ${why}`, { code: 'UNDECLARED' });

// An own database of cloud type sqlite, global for the system door only; a use <owner>.<name> comes later.
export const declaredSqlite = (
  file: DataFile,
  service: string,
  name: string,
  want: 'user' | 'global' | 'any' = 'user'
): void => {
  if (/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(name))
    throw undeclared(name, 'a shared database is not served yet');
  if (!kit.DatabaseNameSchema.safeParse(name).success)
    throw kit.fail('VALIDATION_ERROR', 'the database name is not [a-z][a-z0-9-]*', {
      code: 'BAD_NAME',
    });
  const declared = file.services[service]?.databases ?? {};
  const entry = Object.hasOwn(declared, name) ? declared[name] : undefined;
  if (!entry || kit.databaseTypeOf(entry, HOST.kind) !== 'sqlite')
    throw undeclared(name, `${file.services[service]?.ext} declares no such sqlite database`);
  const global = kit.isGlobalDatabase(entry);
  if (want === 'global' && !global)
    throw kit.fail('FORBIDDEN', 'a call with no user token reaches only a global database');
  if (want === 'user' && global) throw undeclared(name, 'a global database is not served yet');
};

// run and batch change data: they need a write token; all and get take read or write.
const accessOf = (req: Request) => {
  const op = (req.body as { op?: unknown } | undefined)?.op;
  return op === 'run' || op === 'batch' ? 'write' : 'read';
};

// The file of the door's user, or _global; only a read token opens read-only.
const placeOf = (dataDir: string, door: Door, own: { ext: string; name: string }) =>
  door.kind === 'system'
    ? { path: globalSqlitePath(dataDir, own), mode: 'write' as const }
    : { path: sqlitePath(dataDir, { ...own, sub: door.sub }), mode: modeOf(door) };
const modeOf = (door: Door): kit.DatabaseMode =>
  door.kind === 'user' && door.verb === 'read' ? 'read' : 'write';

// Written and committed before any folder or file of the target user is touched (fail closed).
const audited = async (deps: SqlDeps, req: Request, res: Response, database: string) => {
  const door = doorOfResponse(res);
  if (door.kind !== 'admin') return;
  const [extension, op] = [keyOf(res).ext, String((req.body as { op?: unknown }).op)];
  const [route, agcid] = [`POST /v1/db/${database}/sql`, String(res.locals['agcid'])];
  const where = { apphost: deps.file.host, extension, database, type: 'sqlite' as const };
  const who = { ...where, op, route, agcid };
  const by = { adminSub: door.admin, jti: door.jti, targetUser: door.sub };
  await writeAudit(deps.audit, { at: new Date(), ...who, ...by, reason: door.reason });
  deps.log.info('data.admin', { ...who, ...by });
};

const NO_GUARDS = 'this Node has no SQLite authorizer or length limit';

const answer = (deps: SqlDeps): RequestHandler => {
  const { dataDir } = deps;
  return async (req, res) => {
    const [{ service, ext }, door] = [keyOf(res), doorOfResponse(res)];
    const name = String(req.params['name']);
    declaredSqlite(deps.file, service, name, door.kind === 'system' ? 'global' : 'user');
    const call = sqlCallOf(req.body);
    if (!(await deps.guards())) throw kit.fail('UNAVAILABLE', NO_GUARDS);
    const { path: file, mode } = placeOf(dataDir, door, { ext, name });
    await audited(deps, req, res, name);
    // Pending migrations stored by the migrate route run at open, in mode own, with the authorizer.
    const migrationsDir = migrationsPath(dataDir, { ext, name });
    const input = { dataDir, ownerId: ext, name, mode, file, maxBytes: deps.fileBytes };
    const withMigrations = { ...input, limits: SERVICE_LIMITS, migrationsDir };
    const outcome = await holdSlot(res, async () => {
      await assertPlainDir(dataDir, [ext, name]);
      return deps.pool.call(withMigrations, call);
    });
    if (!outcome.ok) throw failOf(outcome);
    await sendValue(res, deps.replies, outcome.value);
  };
};

// POST /v1/db/:name/sql: the extension from its key, then a slot and the body bytes, then the body, then the user from its token.
export const sqlRoute = (deps: SqlDeps) => [
  closeUnread,
  requireKey(deps.ring, 'service'),
  inFlight(),
  admitBody(deps.budget, deps.bodyMs),
  ...jsonBody,
  requireDoor({ tokens: deps.tokens, file: deps.file, access: accessOf }),
  ...(deps.postgres ? [deps.postgres] : []),
  answer(deps),
];
