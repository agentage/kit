import { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import * as kit from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';
import { keyOf } from './keys.js';
import { holdSlot, inFlight, jsonBody } from './limits.js';
import { type PgDatabases } from './pg-databases.js';
import { errorOf, pgEntry } from './pg-route.js';
import { MIGRATE_MS } from './postgres/migrate.js';

export type PgMigrateDeps = { file: DataFile; postgres: PgDatabases };

// The kit's file name rule (store/migrations.ts); 500 files of 1 MiB at most, under the 8 MiB body.
const NAME = /^[0-9]{3}-[a-z0-9-]+\.sql$/;
const FileSchema = z.strictObject({ name: z.string().regex(NAME), sql: z.string().max(2 ** 20) });
export const MigrateBodySchema = z.strictObject({
  files: z
    .array(FileSchema)
    .max(500)
    .refine((files) => new Set(files.map((f) => f.name)).size === files.length, 'a name twice'),
});

const filesOf = (body: unknown) => {
  const read = MigrateBodySchema.safeParse(body);
  if (read.success) return read.data.files;
  throw kit.fail('VALIDATION_ERROR', 'Not a migrate body: files of NNN-name.sql', {
    code: 'BAD_NAME',
  });
};

// POST /v1/migrate/:name on postgres: only the migrate key of the service, never a user token.
const answer =
  ({ file, postgres }: PgMigrateDeps): RequestHandler =>
  async (req, res, next) => {
    const [{ service }, name] = [keyOf(res), String(req.params['name'])];
    if (!pgEntry(file, service, name)) return next();
    const files = filesOf(req.body);
    const target = { service, database: name };
    const run = () => postgres.migrate(target, files);
    const done = await holdSlot(res, run).catch((err: unknown) => Promise.reject(errorOf(err)));
    res.set('Cache-Control', 'no-store').json(kit.ok(done));
  };

// After migrateRoute's key check: one run of a service at a time, held until the run ends.
export const pgMigrate = (deps: PgMigrateDeps): RequestHandler =>
  Router({ mergeParams: true }).use(inFlight(1, MIGRATE_MS + 10_000), ...jsonBody, answer(deps));
