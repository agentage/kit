import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const PGLITE = '@electric-sql/pglite';

// PGlite minor to the PostgreSQL major it runs; a data folder's PG_VERSION names the major that made it.
const ENGINE_MAJORS: Record<string, number> = { '0.4': 17, '0.5': 18, '0.6': 19 };

export const DATA_VERSION = 'DATA_VERSION';

const said = (dataDir: string, found: number, engine: number): string =>
  found < engine
    ? `the data folder ${dataDir} holds PostgreSQL ${found} data; this host runs PostgreSQL ${engine} and cannot open it. Nothing was changed: keep the folder, its data needs a dump with PostgreSQL ${found} and a restore with PostgreSQL ${engine}`
    : `the data folder ${dataDir} holds PostgreSQL ${found} data, newer than the PostgreSQL ${engine} of this host: update the host. Nothing was changed`;

// A data folder of another PostgreSQL major: refused before PGlite opens it, so the folder stays as it was.
export class DataVersionError extends Error {
  override readonly name = 'DataVersionError';
  readonly code = DATA_VERSION;

  constructor(
    readonly dataDir: string,
    readonly found: number,
    readonly engine: number
  ) {
    super(said(dataDir, found, engine));
  }
}

const versionAbove = (entry: string): string | undefined => {
  for (let dir = dirname(entry); dir !== dirname(dir); dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
    if (pkg.name === PGLITE) return pkg.version;
  }
  return undefined;
};

// The PostgreSQL major of the PGlite at entry (its resolved main file); unknown when not in the table.
export const engineMajorAt = (entry: string): number | undefined => {
  const [major, minor] = (versionAbove(entry) ?? '').split('.');
  return ENGINE_MAJORS[`${major}.${minor}`];
};

const resolveFrom = (base: string): string | undefined => {
  try {
    return createRequire(base).resolve(PGLITE);
  } catch {
    return undefined;
  }
};

// The same order as loadPglite: the kit's own copy, then the hosted package's.
export const engineMajor = (from?: string, kit = import.meta.url): number | undefined => {
  const entry = resolveFrom(kit) ?? (from ? resolveFrom(join(from, 'package.json')) : undefined);
  return entry ? engineMajorAt(entry) : undefined;
};

// The major in dataDir/PG_VERSION; none or not a number: PGlite decides, as before.
export const dataMajor = (dataDir: string): number | undefined => {
  const file = join(dataDir, 'PG_VERSION');
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, 'utf8').trim();
  return /^\d+$/.test(text) ? Number(text) : undefined;
};

export const checkDataVersion = (dataDir: string, engine: number | undefined): void => {
  const found = dataMajor(dataDir);
  if (found === undefined || engine === undefined || found === engine) return;
  throw new DataVersionError(dataDir, found, engine);
};
