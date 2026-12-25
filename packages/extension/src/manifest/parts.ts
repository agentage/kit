import { type CodePart, type ExtensionPackage, type Parts } from './manifest.schema.js';
import {
  IMAGE_PART_KINDS,
  STORE_KINDS,
  type ImagePartKind,
  type StoreKind,
} from './primitives.schema.js';
import { isSharedKey } from './qualified-key.js';

interface NormalizedParts {
  code: Partial<Record<ImagePartKind | 'cli', { entry?: string }>>;
  store?: StoreKind;
}

// Only the entry: the worker's own-service ask is read by workerAskOf.
const normalizeCode = (
  part: CodePart | Parts['worker'] | undefined
): { entry?: string } | undefined => {
  if (part === undefined || part === false) return undefined;
  return part === true || part.entry === undefined ? {} : { entry: part.entry };
};

const storeKind = (store: Parts['store']): StoreKind | undefined =>
  typeof store === 'object' ? store.kind : store;

// The manifest accepts `api: true` and `store: "postgres"`; the kit works on one shape.
export const normalizeParts = (parts: Parts): NormalizedParts => {
  const code: NormalizedParts['code'] = {};
  for (const kind of [...IMAGE_PART_KINDS, 'cli'] as const) {
    const normalized = normalizeCode(parts[kind]);
    if (normalized) code[kind] = normalized;
  }
  const store = storeKind(parts.store);
  return store ? { code, store } : { code };
};

export const imageParts = (pkg: ExtensionPackage): ImagePartKind[] => {
  const { code } = normalizeParts(pkg.agentage.parts);
  return IMAGE_PART_KINDS.filter((kind) => code[kind] !== undefined);
};

// The parts one host process runs (the daemon's child, the one container); pages and ui wait for phase 2.
const HOST_PARTS = ['api', 'mcp', 'worker'] as const;

export type HostPartKind = (typeof HOST_PARTS)[number];

export const hostParts = (pkg: ExtensionPackage): HostPartKind[] =>
  HOST_PARTS.filter((kind) => imageParts(pkg).includes(kind));

export const entryOf = (pkg: ExtensionPackage, part: ImagePartKind | 'cli'): string =>
  normalizeParts(pkg.agentage.parts).code[part]?.entry ?? `./dist/${part}/index.js`;

const secretEntries = (pkg: ExtensionPackage) =>
  (pkg.agentage.secrets ?? []).map((s) => (typeof s === 'string' ? { name: s } : s));

// A shared.<name> secret is not a file of this extension, so no part mounts it.
const ownSecrets = (pkg: ExtensionPackage) =>
  secretEntries(pkg).filter((s) => !isSharedKey(s.name));

export const secretNames = (pkg: ExtensionPackage): string[] => ownSecrets(pkg).map((s) => s.name);

const scopedOf = (pkg: ExtensionPackage) =>
  ownSecrets(pkg).flatMap((s) =>
    'parts' in s && s.parts ? [{ name: s.name, parts: s.parts }] : []
  );

// The names every part but ui mounts: the record's `secrets`.
export const unscopedSecretNames = (pkg: ExtensionPackage): string[] =>
  ownSecrets(pkg)
    .filter((s) => !('parts' in s && s.parts))
    .map((s) => s.name);

export const scopedSecrets = (pkg: ExtensionPackage) =>
  Object.fromEntries(scopedOf(pkg).map((s) => [s.name, s.parts]));

export const mountedIn = (pkg: ExtensionPackage, part: ImagePartKind, names = secretNames(pkg)) => {
  const scoped = new Map(scopedOf(pkg).map((s) => [s.name, s.parts as string[]]));
  return names.filter((n) => part !== 'ui' && (scoped.get(n)?.includes(part) ?? true));
};

export const optionalSecretNames = (pkg: ExtensionPackage | undefined): string[] =>
  pkg?.agentageOptionalSecrets ?? [];

// The mounted names with no value of which the part does not start.
export const requiredIn = (pkg: ExtensionPackage, part: ImagePartKind): string[] =>
  mountedIn(pkg, part).filter((n) => !optionalSecretNames(pkg).includes(n));

export const unmountedIn = (pkg: ExtensionPackage | undefined, part: ImagePartKind): string[] =>
  pkg ? secretNames(pkg).filter((n) => !mountedIn(pkg, part).includes(n)) : [];

export const storeOf = (pkg: ExtensionPackage): StoreKind | undefined =>
  normalizeParts(pkg.agentage.parts).store;

export const hasStore = (pkg: ExtensionPackage, kind: StoreKind): boolean => storeOf(pkg) === kind;

// A git database on any host kind (type 'git', or local or cloud 'git').
export const declaresGitDatabase = (pkg: ExtensionPackage): boolean =>
  Object.values(pkg.agentage.databases ?? {}).some(({ type }) =>
    typeof type === 'object' ? type.local === 'git' || type.cloud === 'git' : type === 'git'
  );

// A git store or a git database: the git binary and a writable folder on the /data volume.
export const usesGitFolder = (pkg: ExtensionPackage): boolean =>
  hasStore(pkg, 'git') || declaresGitDatabase(pkg);

// The migrate rule: the api image carries migrations/ and a migrate job only for such a kind.
export const migratesStore = (pkg: ExtensionPackage): boolean => {
  const kind = storeOf(pkg);
  return kind !== undefined && STORE_KINDS[kind].migrations;
};

// dist/app/app.json names the hashed files of the last app build; the host reads it.
export const APP_DIR = 'dist/app';
export const APP_META_FILE = 'app.json';

// The app part: a browser bundle the host serves from dist/app, never an image or a child.
export const appOf = (pkg: ExtensionPackage) =>
  pkg.agentage.parts.app ? pkg.agentage.app : undefined;
