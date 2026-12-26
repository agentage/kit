import { type AgentRow } from '../agents/agent-row.schema.js';
import { formatIssues, readJsonIfExists } from '../manifest/read-manifest.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { isSystemExtension, systemGrantOf, workerAskOf } from '../shared/declared.js';
import {
  normalizeParts,
  scopedSecrets,
  unscopedSecretNames,
  type HostPartKind,
} from '../manifest/parts.js';
import { type ImagePartKind } from '../manifest/primitives.schema.js';
import {
  ExtensionRecordSchema,
  type DiscoveryDocument,
  type ExtensionRecord,
} from './discovery.schema.js';
import { type AppRowDoc, type ServesKind } from './served.schema.js';
import { shortText } from './short-text.js';

export interface BuildInfo {
  commit: string;
  buildTime: string;
}

export type PartImages = Partial<Record<ImagePartKind, string>>;

// An older host program refuses a document with `agents`, so only a reader that sends this gets them.
export const AGENTS_HEADER = 'x-agentage-agents';

export const DEFAULT_RECORD_FILE = '/run/agentage/agentage-extension.json';

export interface RecordExtras {
  openapi?: string;
  tools?: { name: string; scope: string; description?: string }[];
  widgets?: { name: string; element: string; module: string }[];
  migrations?: number;
  // Of an api part that serves its agents; never in a build record.
  agents?: AgentRow[];
}

const partsOf = (pkg: ExtensionPackage, images: PartImages, migrations?: number) => {
  const parts: Record<string, unknown> = {};
  for (const [kind, image] of Object.entries(images)) parts[kind] = { image };
  const store = normalizeParts(pkg.agentage.parts).store;
  if (store)
    parts['store'] = migrations === undefined ? { kind: store } : { kind: store, migrations };
  return parts as ExtensionRecord['parts'];
};

// From the manifest, the build, the images by digest and what the code serves.
export const recordOf = (
  pkg: ExtensionPackage,
  build: BuildInfo,
  images: PartImages,
  extras: RecordExtras = {}
): ExtensionRecord => {
  const { id, commands, icon, color } = pkg.agentage;
  const secrets = unscopedSecretNames(pkg);
  const { commit, buildTime } = build;
  const parts = partsOf(pkg, images, extras.migrations);
  const record: ExtensionRecord = { id, version: pkg.version, commit, buildTime, parts };
  if (extras.openapi) record.openapi = extras.openapi;
  if (extras.tools) record.tools = extras.tools;
  if (icon) record.icon = icon;
  if (color) record.color = color;
  if (commands) record.commands = commands.map((command) => command.name);
  if (extras.widgets) record.widgets = extras.widgets;
  if (secrets.length) record.secrets = secrets;
  const { databases, uses } = pkg.agentage;
  if (databases) record.databases = databases;
  if (uses) record.uses = uses;
  if (isSystemExtension(pkg.agentage)) record.system = systemGrantOf(pkg.agentage) ?? true;
  const worker = workerAskOf(pkg.agentage);
  if (worker) record.boundary = { worker };
  if (Object.keys(scopedSecrets(pkg)).length) record.secretParts = scopedSecrets(pkg);
  return record;
};

// What a part serves in discovery: a build record, or the kit host's (parts with no image).
export type ServedRecord = Omit<ExtensionRecord, 'parts' | 'tools'> &
  Pick<DiscoveryDocument, 'parts' | 'tools' | 'description' | 'agents'>;

// The kit host never knows its digest: the parts it runs have no image; pages and ui are not listed.
export const hostedRecordOf = (
  pkg: ExtensionPackage,
  build: BuildInfo,
  hosted: readonly HostPartKind[],
  extras: RecordExtras
): ServedRecord => {
  const record = recordOf(pkg, build, {}, extras);
  const bare = Object.fromEntries(hosted.map((kind) => [kind, {}]));
  const own = typeof pkg['description'] === 'string' && shortText(pkg['description']);
  const description = own ? { description: own } : {};
  const agents = extras.agents?.length ? { agents: extras.agents } : {};
  return { ...record, ...description, ...agents, parts: { ...bare, ...record.parts } };
};

export const validateRecord = (value: unknown): ExtensionRecord => {
  const result = ExtensionRecordSchema.safeParse(value);
  if (result.success) return result.data;
  throw new Error(`invalid extension record: ${formatIssues(result.error.issues)}`);
};

// No file means no record is mounted; any other read error stops the part from starting.
export const loadRecord = async (file: string): Promise<ExtensionRecord | null> => {
  const record = await readJsonIfExists(file);
  return record === undefined ? null : validateRecord(record);
};

// What this container answers for (its part kinds, app with its nav row): read where it is served.
export interface Serving {
  serves: ServesKind[];
  app?: AppRowDoc;
}

// A part image serves its own part; a host every part it runs, and app when it has a nav row.
export const servingOf = (parts: readonly ImagePartKind[], app?: AppRowDoc): Serving =>
  app ? { serves: [...parts, 'app'], app } : { serves: [...parts] };

export const discoveryDocument = (record: ServedRecord, host: string, serving: Serving) => {
  const { id, version, commit, buildTime, ...rest } = record;
  delete rest.secrets;
  delete rest.secretParts;
  delete rest.databases;
  delete rest.uses;
  delete rest.system;
  delete rest.boundary;
  const app = serving.app && { app: serving.app };
  return { id, version, commit, buildTime, host, ...rest, serves: serving.serves, ...app };
};
