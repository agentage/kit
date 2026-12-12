import { type RequestHandler } from 'express';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { type Deleting } from './deleting.js';
import { keyOf } from './keys.js';
import { holdSlot, sqlCallOf } from './limits.js';
import { type PgDatabases } from './pg-databases.js';
import { type AuditDeps, audited, doorOfResponse } from './doors.js';
import { type ReplyGate, sendValue } from './reply-gate.js';
import { failOf } from './sql-route.js';

export type PgRouteDeps = {
  postgres: PgDatabases;
  deleting: Deleting;
  replies: ReplyGate;
} & AuditDeps;

const HOST = { kind: 'cloud' } as const;
type Entry = Parameters<typeof kit.databaseTypeOf>[0];

const isPg = (entry: Entry) => kit.databaseTypeOf(entry, HOST.kind) === 'postgres';
const undeclared = (name: string, why: string) =>
  kit.fail('NOT_FOUND', `database ${name}: ${why}`, { code: 'UNDECLARED' });

// An own postgres entry of the key's service, by the service's data.json; any other name goes on to sqlite.
export const pgEntry = (file: DataFile, service: string, name: string) => {
  const declared = file.services[service]?.databases ?? {};
  const entry = Object.hasOwn(declared, name) ? declared[name] : undefined;
  if (!entry || !isPg(entry)) return undefined;
  if (kit.isGlobalDatabase(entry)) throw undeclared(name, 'a global database is not served yet');
  // The estate gives a service one postgres database: a second name would share its tables.
  if (Object.values(declared).filter(isPg).length > 1)
    throw undeclared(name, 'a service with two postgres databases is not served');
  return entry;
};

export const errorOf = (err: unknown) => (err instanceof kit.SharedError ? failOf(err) : err);

// POST /v1/db/:name/sql on postgres: as the token's sub, read only for a read token. The admin door
// writes its record first, then runs as the admin login for the named user (doors.ts).
export const pgAnswer =
  ({ file, postgres, audit, log, deleting, replies }: PgRouteDeps): RequestHandler =>
  async (req, res, next) => {
    const [{ service }, name] = [keyOf(res), String(req.params['name'])];
    if (!pgEntry(file, service, name)) return next();
    const door = doorOfResponse(res);
    // A delete of the user waits for the call: the count runs from the guard to the end of the work.
    const counted = <T>(work: () => Promise<T>) =>
      door.kind === 'system' ? work() : deleting.track(door.sub, work);
    const value = await counted(async () => {
      const call = sqlCallOf(req.body);
      const target = { service, database: name };
      // A global postgres database is not served (pgEntry), so the system door never comes here.
      const run = () => {
        if (door.kind === 'admin') return postgres.adminCall(target, door.sub, call);
        if (door.kind === 'system') throw undeclared(name, 'a global database is not served yet');
        // The user of a token or of the system door: the app login, bound to that sub by the row rule.
        const read = door.kind === 'user' && door.verb === 'read';
        return postgres.call(target, door.sub, read ? 'read' : 'write', call);
      };
      await audited({ file, audit, log }, req, res, { database: name, type: 'postgres' });
      return holdSlot(res, run).catch((err: unknown) => Promise.reject(errorOf(err)));
    });
    // The wait for the gate is outside the count: a delete of the user must not wait on other replies.
    await sendValue(res, replies, value);
  };

// The health check: degraded while a control connection is lost; never a 503 for sqlite's sake.
export const pgHealth = (postgres: PgDatabases) => async (): Promise<'ok' | 'degraded'> =>
  postgres.degraded() ? 'degraded' : 'ok';
