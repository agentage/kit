import { z } from 'zod';

// Platform names, the daemon's first path segments and cli verbs, plus Windows device names: an id is a folder name on machines.
const RESERVED_NAMES =
  'auth www api shared config sync mail mcp ui app shell host health git setup status update extension add remove help con prn aux nul'.split(
    ' '
  );
const NUMBERED_DEVICES = ['com', 'lpt'];

// Every id no extension may take, each one written out.
export const RESERVED_EXTENSION_IDS: readonly string[] = [
  ...RESERVED_NAMES,
  ...NUMBERED_DEVICES.flatMap((name) => Array.from({ length: 10 }, (_, n) => `${name}${n}`)),
];

export const EXTENSION_ID_MAX = 32;

// The same list in its short form: the pattern is in the published JSON schemas.
const RESERVED_PATTERN = [...RESERVED_NAMES, ...NUMBERED_DEVICES.map((d) => `${d}[0-9]`)].join('|');

export const ExtensionIdSchema = z
  .string()
  .max(EXTENSION_ID_MAX)
  .regex(new RegExp(`^(?!(?:${RESERVED_PATTERN})$)[a-z][a-z0-9-]*$`), {
    message: 'lowercase id, never a name the platform owns',
  });

export const FIRST_PARTY_IDS = [
  'root',
  'cloud',
  'market',
  'marketplace',
  'logs',
  'memory',
  'catalog',
  'dashboard',
  'docs',
] as const;

// The ids that may ask for the shell apis beyond their own (agentage.app.shell): the marketplace.
export const SHELL_API_IDS = ['marketplace'] as const;

export const PackageNameSchema = z
  .string()
  .max(214)
  .regex(/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/);

export const VersionSchema = z
  .string()
  .regex(
    /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/
  );

export const SemverRangeSchema = z
  .string()
  .max(64)
  .regex(/^[0-9xX*^~<>=| .-]+[0-9A-Za-z.-]*$/);

export const CommandNameSchema = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9-]*$/);

export const SettingKeySchema = z
  .string()
  .max(64)
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/);

export const SecretNameSchema = z
  .string()
  .max(48)
  .regex(/^[a-z][a-z0-9-]*$/);

// A manifest secret may be shared.<name>; a mounted file and a record name never have the dot.
export const ManifestSecretNameSchema = z.union([
  SecretNameSchema,
  z
    .string()
    .max(55)
    .regex(/^shared\.[a-z][a-z0-9-]*$/),
]);

export const DatabaseNameSchema = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9-]*$/);

export const PackagePathSchema = z
  .string()
  .max(256)
  .regex(/^\.\/[A-Za-z0-9._/-]+$/);

export const STORE_KINDS = {
  postgres: { migrations: true },
  signoz: { migrations: false },
  git: { migrations: false },
  clickhouse: { migrations: false },
} as const;

// STORE_KINDS[kind].migrations: the api image carries a migrate job. SERVED_KINDS moves with the estate.
export const SERVED_KINDS: readonly StoreKind[] = ['postgres', 'signoz', 'git', 'clickhouse'];

export const StoreKindSchema = z.enum(Object.keys(STORE_KINDS) as [StoreKind, ...StoreKind[]]);

export const FULL_SHA = /^[0-9a-f]{40}$/;

export const CommitSchema = z.string().regex(FULL_SHA, { message: 'full 40-hex git sha' });

// {id}_{name}: an id has no _ and a name starts with a letter.
const OWN_TOOL_REST = /^_[a-z][a-z0-9_-]*$/;

export const PrefixedToolNameSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*_[a-z][a-z0-9_-]*$/);

export const ownsTool = (id: string, name: string): boolean =>
  name.startsWith(id) && OWN_TOOL_REST.test(name.slice(id.length));

export const IMAGE_PART_KINDS = ['pages', 'ui', 'api', 'mcp', 'worker'] as const;

export type ImagePartKind = (typeof IMAGE_PART_KINDS)[number];

export const camelName = (name: string): string =>
  name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export const SecretPartSchema = z.enum(['pages', 'api', 'mcp', 'worker']);

export type StoreKind = keyof typeof STORE_KINDS;

// A lucide icon name.
export const IconNameSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*$/);

export const EXTENSION_COLORS = [
  'amber',
  'blue',
  'green',
  'violet',
  'red',
  'cyan',
  'pink',
  'slate',
] as const;

export const ColorSchema = z.enum(EXTENSION_COLORS);

export type ExtensionColor = z.infer<typeof ColorSchema>;
