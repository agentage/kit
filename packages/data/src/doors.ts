import { type Request, type RequestHandler, type Response } from 'express';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { keyOf } from './keys.js';
import { checkUserToken, type DataAccess, type UserTokenDeps } from './user-token.js';

// user: the token's own data; system: the extension's _global data; admin: one named user, audited.
export type Door =
  | { kind: 'user'; sub: string; verb: DataAccess }
  | { kind: 'system' }
  | { kind: 'admin'; sub: string; admin: string; jti: string; reason: string };

export const [FOR_USER, ADMIN_REASON, ADMIN_USER] = [
  'x-agentage-for-user',
  'x-agentage-admin-reason',
  'x-agentage-admin-user',
];
const DOORS = [FOR_USER, ADMIN_REASON, ADMIN_USER];

// Postgres and git keep these closed until their system and admin doors come.
export const closedDoors = (req: Request) => {
  if (DOORS.some((h) => req.get(h) !== undefined))
    throw kit.fail('FORBIDDEN', 'the system and admin doors are not open');
};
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

const doorOf = async (req: Request, res: Response, deps: DoorDeps): Promise<Door> => {
  if (req.get(FOR_USER) !== undefined)
    throw kit.fail('FORBIDDEN', 'a call with no user token cannot name a user');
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

type DoorDeps = { tokens: UserTokenDeps; file: DataFile; access: (req: Request) => DataAccess };

// After the key: which door the call uses, and who it acts as.
export const requireDoor =
  (deps: DoorDeps): RequestHandler =>
  async (req, res, next) => {
    res.locals['dataDoor'] = await doorOf(req, res, deps);
    next();
  };

export const doorOfResponse = (res: Response): Door => res.locals['dataDoor'] as Door;

// Postgres and git serve the user door only until their system and admin doors come.
export const userDoorOnly = (res: Response): void => {
  if (doorOfResponse(res).kind !== 'user')
    throw kit.fail('FORBIDDEN', 'the system and admin doors of this type are not open');
};
