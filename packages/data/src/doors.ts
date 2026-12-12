import { type Request, type RequestHandler, type Response } from 'express';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { type AuditRecord, type AuditStore, writeAudit } from './audit.js';
import { keyOf } from './keys.js';
import { checkUserToken, type DataAccess, type UserTokenDeps } from './user-token.js';

// user: the token's own data; system: the extension's _global data; forUser: one named user of an
// extension with the system grant, logged; admin: one named user, audited.
export type Door =
  | { kind: 'user'; sub: string; verb: DataAccess }
  | { kind: 'system' }
  | { kind: 'forUser'; sub: string }
  | { kind: 'admin'; sub: string; admin: string; jti: string; reason: string };

export const [FOR_USER, ADMIN_REASON, ADMIN_USER] = [
  'x-agentage-for-user',
  'x-agentage-admin-reason',
  'x-agentage-admin-user',
];
const HOST = { kind: 'cloud' } as const;
const SUB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const REASON = /^[\x20-\x7e]{1,200}$/;

// The admin scope comes only from auth's exchange; a doubled or empty header fails the patterns.
const adminDoor = async (req: Request, res: Response, tokens: UserTokenDeps): Promise<Door> => {
  const user = await checkUserToken(req.get('authorization'), keyOf(res).ext, 'admin', tokens);
  const [reason, target] = [req.get(ADMIN_REASON) ?? '', req.get(ADMIN_USER) ?? ''];
  if (!REASON.test(reason))
    throw kit.fail('FORBIDDEN', 'admin needs a reason of 1 to 200 printable characters');
  if (!SUB.test(target) || target === user.sub)
    throw kit.fail('FORBIDDEN', `admin needs one other user id in ${ADMIN_USER}`);
  return { kind: 'admin', sub: target, admin: user.sub, jti: user.jti, reason };
};

// Only a global sqlite database of a service with the system grant: any other call with no token is a 401.
const systemGlobal = (file: DataFile, service: string, req: Request): boolean => {
  const [name, declared] = [String(req.params['name']), file.services[service]?.databases ?? {}];
  const entry = Object.hasOwn(declared, name) ? declared[name] : undefined;
  const sqlite = entry && kit.databaseTypeOf(entry, HOST.kind) === 'sqlite';
  return Boolean(file.services[service]?.system && sqlite && kit.isGlobalDatabase(entry));
};

const noGrant = (why: string) => kit.fail('FORBIDDEN', `the system door: ${why}`);

// Spec 6: only a service with the system grant, one user, no user token and no admin header. A doubled
// header is joined with a comma and fails the pattern. Every refusal is a 403, never a fall through.
const forUserDoor = (req: Request, res: Response, file: DataFile): Door => {
  const service = keyOf(res).service;
  if (!file.services[service]?.system)
    throw noGrant('a call with no user token cannot name a user');
  if (req.get('authorization')) throw noGrant('a user token cannot name a user');
  if (req.get(ADMIN_REASON) !== undefined || req.get(ADMIN_USER) !== undefined)
    throw noGrant('the admin headers cannot come with it');
  const sub = req.get(FOR_USER) ?? '';
  if (!SUB.test(sub)) throw noGrant(`${FOR_USER} needs one safe user id`);
  if (systemGlobal(file, service, req)) throw noGrant('a global database has no user');
  return { kind: 'forUser', sub };
};

export type DoorDeps = {
  tokens: UserTokenDeps;
  file: DataFile;
  // The verb the route needs; a route with more than one reads it from the request.
  access: (req: Request) => DataAccess;
};

const doorOfCall = async (req: Request, res: Response, deps: DoorDeps): Promise<Door> => {
  if (req.get(FOR_USER) !== undefined) return forUserDoor(req, res, deps.file);
  if (req.get(ADMIN_REASON) !== undefined || req.get(ADMIN_USER) !== undefined)
    return adminDoor(req, res, deps.tokens);
  if (!req.get('authorization') && systemGlobal(deps.file, keyOf(res).service, req))
    return { kind: 'system' };
  const user = await checkUserToken(
    req.get('authorization'),
    keyOf(res).ext,
    deps.access(req),
    deps.tokens
  );
  res.locals['dataUser'] = user;
  return { kind: 'user', sub: user.sub, verb: user.verb };
};

// After the key: which door the call uses, and who it acts as. The door is kept on the response.
export const doorOf = async (req: Request, res: Response, deps: DoorDeps): Promise<Door> => {
  const door = await doorOfCall(req, res, deps);
  res.locals['dataDoor'] = door;
  return door;
};

export const requireDoor =
  (deps: DoorDeps): RequestHandler =>
  async (req, res, next) => {
    await doorOf(req, res, deps);
    next();
  };

export const doorOfResponse = (res: Response): Door => res.locals['dataDoor'] as Door;

export type AuditDeps = { file: DataFile; audit: AuditStore; log: kit.Log };

// The system calls of each extension since the start of the process; the log row carries the count.
const systemCalls = new Map<string, number>();
const countOf = (ext: string): number => {
  const count = (systemCalls.get(ext) ?? 0) + 1;
  systemCalls.set(ext, count);
  return count;
};

// What an admin call does: the database and the engine, and on git the service and the request.
export interface AuditCall {
  database: string;
  type: AuditRecord['type'];
  op?: string;
  route?: string;
}

// A system door (forUser) writes one log row data.system, with a count for each extension, no SQL text.
// An admin door writes its record and commits it before any data of the target user is touched (fail
// closed). The type names the engine; no SQL text and no value is in the record; a forced git update is written after the push by git-forced.ts, with the ref and both ids in route.
export const audited = async (
  deps: AuditDeps,
  req: Request,
  res: Response,
  call: AuditCall
): Promise<void> => {
  const door = doorOfResponse(res);
  if (door.kind !== 'admin' && door.kind !== 'forUser') return;
  const { database, type } = call;
  const [extension, op] = [keyOf(res).ext, call.op ?? String((req.body as { op?: unknown }).op)];
  const [route, agcid] = [call.route ?? `POST /v1/db/${database}/sql`, String(res.locals['agcid'])];
  const where = { apphost: deps.file.host, extension, database, type };
  const who = { ...where, op, route, agcid };
  if (door.kind === 'forUser')
    return deps.log.info('data.system', { ...who, sub: door.sub, count: countOf(extension) });
  const by = { adminSub: door.admin, jti: door.jti, targetUser: door.sub };
  await writeAudit(deps.audit, { at: new Date(), ...who, ...by, reason: door.reason });
  deps.log.info('data.admin', { ...who, ...by });
};
