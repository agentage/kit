import { type Request, type RequestHandler } from 'express';
import * as kit from '@agentage/extension/internal';
import { admitBody, type BodyBudget, closeUnread } from './body-budget.js';
import { type DataFile } from './data-file.js';
import { keyOf, type KeyRing, requireKey } from './keys.js';
import { holdSlot, inFlight, jsonBody, SERVICE_LIMITS, sqlCallOf } from './limits.js';
import { type SqlitePool } from './sqlite-pool.js';
import { assertPlainDir } from './migration-store.js';
import { migrationsPath, sqlitePath } from './sqlite-path.js';
import { type ReplyGate, sendValue } from './reply-gate.js';
import { requireUser, userOf, type UserTokenDeps } from './user-token.js';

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
};

// The system door (forUser) and the admin door come in later PRs: closed until then.
const DOORS = ['x-agentage-for-user', 'x-agentage-admin-reason', 'x-agentage-admin-user'];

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

// Only an own, user (not global) database of cloud type sqlite; a use <owner>.<name> comes later.
export const declaredSqlite = (file: DataFile, service: string, name: string): void => {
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
  if (kit.isGlobalDatabase(entry)) throw undeclared(name, 'a global database is not served yet');
};

export const closedDoors = (req: Request) => {
  if (DOORS.some((h) => req.get(h) !== undefined))
    throw kit.fail('FORBIDDEN', 'the system and admin doors are not open');
};

// run and batch change data: they need a write token; all and get take read or write.
const userFor =
  (tokens: UserTokenDeps): RequestHandler =>
  (req, res, next) => {
    const op = (req.body as { op?: unknown } | undefined)?.op;
    const writes = op === 'run' || op === 'batch';
    return requireUser(tokens, writes ? 'write' : 'read')(req, res, next);
  };

const answer = (deps: SqlDeps): RequestHandler => {
  const { dataDir } = deps;
  return async (req, res) => {
    closedDoors(req);
    const [{ service, ext }, { sub, verb }] = [keyOf(res), userOf(res)];
    const name = String(req.params['name']);
    declaredSqlite(deps.file, service, name);
    const call = sqlCallOf(req.body);
    if (!(await deps.guards()))
      throw kit.fail('UNAVAILABLE', 'this Node has no SQLite authorizer or length limit');
    const path = sqlitePath(dataDir, { sub, ext, name });
    const mode: kit.DatabaseMode = verb === 'read' ? 'read' : 'write';
    // Pending migrations stored by the migrate route run at open, in mode own, with the authorizer.
    const migrationsDir = migrationsPath(dataDir, { ext, name });
    const input = { dataDir, ownerId: ext, name, mode, file: path, maxBytes: deps.fileBytes };
    const limits = SERVICE_LIMITS;
    const withMigrations = { ...input, limits, migrationsDir };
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
  userFor(deps.tokens),
  ...(deps.postgres ? [deps.postgres] : []),
  answer(deps),
];
