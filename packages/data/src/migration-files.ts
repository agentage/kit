import { createHash } from 'node:crypto';
import { z } from 'zod';
import { fail, MIGRATION_MAX_BYTES, REQUEST_CAPS } from '@agentage/extension/internal';

// The kit's file rule (NNN-name.sql) with a length bound; no separator, no dot beyond .sql.
export const MIGRATION_NAME = /^[0-9]{3}-[a-z0-9-]{1,64}\.sql$/;
export const MIGRATION_CAPS = {
  files: 500,
  fileBytes: MIGRATION_MAX_BYTES,
  totalBytes: 4 * 1024 * 1024,
  bodyBytes: REQUEST_CAPS.maxBytes,
};

const tooLarge = (message: string) => fail('PAYLOAD_TOO_LARGE', message, { code: 'TOO_LARGE' });
const conflict = (message: string) => fail('CONFLICT', message, { code: 'MIGRATION_CHANGED' });

// Well formed: a lone surrogate would not survive the UTF-8 write.
const SqlSchema = z
  .string()
  .min(1)
  .refine((sql) => sql.isWellFormed() && !sql.includes('\0'), 'UTF-8 text with no NUL byte');
const FileSchema = z.strictObject({ name: z.string().regex(MIGRATION_NAME), sql: SqlSchema });
const BodySchema = z.strictObject({ files: z.array(FileSchema).min(1) });

export type MigrationFile = z.infer<typeof FileSchema>;

export const digestOf = (sql: string) => createHash('sha256').update(sql, 'utf8').digest('hex');
const sizeOf = (f: MigrationFile) => Buffer.byteLength(f.sql);

// The whole set of the database: names unique and ascending, the caps held.
export const filesOf = (body: unknown): MigrationFile[] => {
  const read = BodySchema.safeParse(body);
  if (!read.success) throw fail('VALIDATION_ERROR', 'Not a list of NNN-name.sql files');
  const { files } = read.data;
  if (files.length > MIGRATION_CAPS.files) throw tooLarge(`over ${MIGRATION_CAPS.files} files`);
  if (files.some((f, at) => at > 0 && f.name <= (files[at - 1]?.name ?? '')))
    throw fail('VALIDATION_ERROR', 'file names must be unique and in ascending order');
  if (files.some((f) => sizeOf(f) > MIGRATION_CAPS.fileBytes))
    throw tooLarge(`a file over ${MIGRATION_CAPS.fileBytes} bytes`);
  if (files.reduce((sum, f) => sum + sizeOf(f), 0) > MIGRATION_CAPS.totalBytes)
    throw tooLarge(`over ${MIGRATION_CAPS.totalBytes} bytes in all`);
  return files;
};

// A stored file is final (a user file may have run it): same hash is kept, anything else is 409.
export const sortOut = (held: Map<string, string>, files: MigrationFile[]) => {
  const sent = new Map(files.map((f) => [f.name, digestOf(f.sql)]));
  for (const [name, hash] of held)
    if (sent.get(name) !== hash) throw conflict(`${name} was stored with other content or is gone`);
  const last = [...held.keys()].pop() ?? '';
  const fresh = files.filter((f) => !held.has(f.name));
  if (fresh.some((f) => f.name <= last)) throw conflict(`a new file must sort after ${last}`);
  return { fresh, unchanged: files.filter((f) => held.has(f.name)).map((f) => f.name) };
};
