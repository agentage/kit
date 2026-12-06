import express, { type ErrorRequestHandler, type RequestHandler, Router } from 'express';
import * as kit from '@agentage/extension/internal';
import { admitBody } from './body-budget.js';
import { keyOf } from './keys.js';
import { holdSlot, inFlight, SERVICE_LIMITS } from './limits.js';
import { MIGRATION_CAPS, filesOf } from './migration-files.js';
import { storeMigrations, type Validate } from './migration-store.js';
import { declaredSqlite, failOf, type SqlDeps } from './sql-route.js';

type Deps = Pick<
  SqlDeps,
  'dataDir' | 'file' | 'pool' | 'fileBytes' | 'guards' | 'budget' | 'bodyMs'
>;

// A migrate call parses up to 8 MiB: two at a time for one service key, the rest are BUSY.
const MIGRATE_IN_FLIGHT = 2;

const tooBig: ErrorRequestHandler = (err: { type?: string }, _req, _res, next) =>
  next(
    err.type === 'entity.too.large'
      ? kit.fail('PAYLOAD_TOO_LARGE', `over ${MIGRATION_CAPS.bodyBytes} bytes`, {
          code: 'TOO_LARGE',
        })
      : err
  );

// Refusals of the guards and the limits keep their code; any other failure is a bad migration.
const KEPT = new Set(['NOT_ALLOWED', 'QUOTA', 'TOO_LARGE', 'TIMEOUT', 'BUSY', 'UNAVAILABLE']);

// The set runs on an empty file of its own, in a worker, under the authorizer and the call timeout.
const validator =
  ({ dataDir, pool, fileBytes }: Deps, ext: string, name: string): Validate =>
  async (migrationsDir, file) => {
    const input = { dataDir, ownerId: ext, name, mode: 'write', file, migrationsDir } as const;
    const limits = SERVICE_LIMITS;
    try {
      const out = await pool.call(
        { ...input, maxBytes: fileBytes, limits },
        { op: 'get', sql: 'SELECT 1' }
      );
      if (out.ok) return;
      if (KEPT.has(out.code)) throw failOf(out);
      throw kit.fail('VALIDATION_ERROR', out.message, { code: 'BAD_MIGRATION' });
    } finally {
      await pool.invalidate((held) => held.file === file);
    }
  };

const store =
  (deps: Deps): RequestHandler =>
  async (req, res) => {
    const { service, ext } = keyOf(res);
    const name = String(req.params['name']);
    declaredSqlite(deps.file, service, name, 'any');
    const files = filesOf(req.body);
    if (!(await deps.guards()))
      throw kit.fail('UNAVAILABLE', 'this Node has no SQLite authorizer or length limit');
    const run = () => storeMigrations(deps.dataDir, [ext, name], files, validator(deps, ext, name));
    const { changed, ...done } = await holdSlot(res, run);
    // Open handles of every user close, so the next call of each one runs the new files.
    if (changed) await deps.pool.invalidate((held) => held.ownerId === ext && held.name === name);
    res.set('Cache-Control', 'no-store').json(kit.ok(done));
  };

// POST /v1/migrate/:name for a sqlite database: the key is checked; then a slot, the body bytes, the body.
export const sqliteMigrate = (deps: Deps): RequestHandler =>
  Router({ mergeParams: true }).use(
    inFlight(MIGRATE_IN_FLIGHT),
    admitBody(deps.budget, deps.bodyMs),
    express.json({ limit: MIGRATION_CAPS.bodyBytes }),
    tooBig,
    store(deps)
  );
