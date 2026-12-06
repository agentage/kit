import { join, resolve, sep } from 'node:path';
import { DatabaseNameSchema, ExtensionIdSchema, fail } from '@agentage/extension/internal';

// Each part comes from a verified value: sub from the token, ext from the key, name from data.json.
export type SqliteParts = { sub: string; ext: string; name: string };

// One plain folder name: no separator, no dot run, no leading . or _ (_global, _migrations are reserved).
export const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const badName = (message: string) => fail('VALIDATION_ERROR', message, { code: 'BAD_NAME' });

const checkedOwn = ({ ext, name }: Omit<SqliteParts, 'sub'>) => {
  if (!SEGMENT.test(ext) || !ExtensionIdSchema.safeParse(ext).success)
    throw badName('the extension id is not a safe folder name');
  if (!SEGMENT.test(name) || !DatabaseNameSchema.safeParse(name).success)
    throw badName('the database name is not [a-z][a-z0-9-]*, 32 at most');
};

const checked = (parts: SqliteParts): SqliteParts => {
  if (!SEGMENT.test(parts.sub)) throw badName('the user id is not a safe folder name');
  checkedOwn(parts);
  return parts;
};

// <dataDir>/_migrations/<ext>/<name>/: the files the migrate route stored (spec section 9).
export const migrationsPath = (
  dataDir: string,
  { ext, name }: Omit<SqliteParts, 'sub'>
): string => {
  checkedOwn({ ext, name });
  return join(resolve(dataDir), '_migrations', ext, name);
};

// <dataDir>/_global/<ext>/sqlite/<name>/db.sqlite: a constant segment, never a value from a call.
export const globalSqlitePath = (dataDir: string, parts: Omit<SqliteParts, 'sub'>): string => {
  checkedOwn(parts);
  return join(resolve(dataDir), '_global', parts.ext, 'sqlite', parts.name, 'db.sqlite');
};

// <dataDir>/<sub>/<ext>/sqlite/<name>/db.sqlite, and never a file outside <dataDir>/<sub>/<ext>/.
export const sqlitePath = (dataDir: string, parts: SqliteParts): string => {
  const { sub, ext, name } = checked(parts);
  const root = resolve(dataDir);
  const home = resolve(root, sub, ext);
  const file = resolve(home, 'sqlite', name, 'db.sqlite');
  const inside = home === join(root, sub, ext) && file.startsWith(home + sep);
  if (!inside || file !== join(home, 'sqlite', name, 'db.sqlite'))
    throw badName('the database path leaves the folder of the user');
  return file;
};
