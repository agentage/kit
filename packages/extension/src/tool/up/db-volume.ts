import { LOCAL_DB_ENV } from '../../host/data-env.js';
import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { type ImagePartKind } from '../../manifest/primitives.schema.js';

// ctx.db() of `up`: the folders of each user on one volume (host/caller-databases.ts), no data service.
export const DB_DIR = '/db';
export const DB_OWNER = 'db-owner';
const DB_PARTS: readonly ImagePartKind[] = ['api', 'mcp', 'worker'];

export const declaresDatabases = (pkg: ExtensionPackage): boolean =>
  Object.keys(pkg.agentage.databases ?? {}).length > 0;

const dbPart = (pkg: ExtensionPackage, part: ImagePartKind | 'migrate') =>
  declaresDatabases(pkg) && (DB_PARTS as readonly string[]).includes(part);

// PGlite is one process on one folder: the first of api, mcp, worker serves postgres, the others get UNAVAILABLE.
const postgresPart = (parts: ImagePartKind[]) => parts.find((part) => DB_PARTS.includes(part));

export const dbEnv = (pkg: ExtensionPackage, parts: ImagePartKind[], part: ImagePartKind) =>
  dbPart(pkg, part)
    ? {
        [LOCAL_DB_ENV.dir]: DB_DIR,
        ...(postgresPart(parts) === part && { [LOCAL_DB_ENV.postgres]: 'on' }),
      }
    : {};

export const dbVolumes = (pkg: ExtensionPackage, part: ImagePartKind): string[] =>
  dbPart(pkg, part) ? [`db:${DB_DIR}`] : [];

export const dbDependsOn = (pkg: ExtensionPackage, part: ImagePartKind) =>
  dbPart(pkg, part) ? { [DB_OWNER]: { condition: 'service_completed_successfully' } } : {};

// A new volume is root's; the parts run as node, so a one-shot job of a part image gives them the folder first.
export const dbOwnerService = (
  pkg: ExtensionPackage,
  parts: ImagePartKind[],
  tags: Record<string, string>
) => {
  const part = declaresDatabases(pkg) ? postgresPart(parts) : undefined;
  if (!part) return undefined;
  return {
    image: tags[part],
    user: 'root',
    command: ['chown', 'node:node', DB_DIR],
    volumes: [`db:${DB_DIR}`],
    restart: 'no',
  };
};
