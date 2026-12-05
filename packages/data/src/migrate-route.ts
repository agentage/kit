import { type RequestHandler } from 'express';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { closeUnread } from './body-budget.js';
import { keyOf, type KeyRing, requireKey } from './keys.js';

export type MigrateDeps = {
  file: DataFile;
  ring: KeyRing;
  sqlite: RequestHandler;
  // The postgres handler; with none, a postgres name falls to the sqlite one and is UNDECLARED.
  postgres?: RequestHandler;
};

// The host kind whose engine counts here.
const HOST = { kind: 'cloud' } as const;

const isPostgres = (file: DataFile, service: string, name: string): boolean => {
  const declared = file.services[service]?.databases ?? {};
  const entry = Object.hasOwn(declared, name) ? declared[name] : undefined;
  return entry !== undefined && kit.databaseTypeOf(entry, HOST.kind) === 'postgres';
};

// POST /v1/migrate/:name: only the migrate key of the extension, then the handler of the database type.
export const migrateRoute = ({ file, ring, sqlite, postgres }: MigrateDeps): RequestHandler[] => [
  closeUnread,
  requireKey(ring, 'migrate'),
  (req, res, next) => {
    const pg = postgres && isPostgres(file, keyOf(res).service, String(req.params['name']));
    return (pg ? postgres : sqlite)(req, res, next);
  },
];
