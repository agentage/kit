import {
  type ExtensionPackage,
  isGlobalDatabase,
  resolveShared,
  SharedError,
  UsesError,
} from '@agentage/extension/internal';
import { type BrokerTargets } from './db-broker.js';
import {
  type Agentage,
  installedManifests,
  ownersOf,
  readBuckets,
  type Installed,
} from './installed.js';
import { launchConflict } from './shared-declared.js';
import { type SupervisorDeps, type Values } from './supervisor.js';

export const SHARED_REFUSED = 'SHARED_REFUSED';

export interface SharedLaunch {
  sharedSettings: Record<string, unknown>;
  sharedSecrets: Record<string, string>;
  databases: BrokerTargets;
  // What this start resolved: a later change compares against it, not against the files.
  print: string;
}

export const NO_SHARED: SharedLaunch = {
  sharedSettings: {},
  sharedSecrets: {},
  databases: {},
  print: '',
};

type Owners = ReadonlyMap<string, Agentage>;

// Own, shared and used values and database modes of one extension, or why it would not start.
export const printOf = (own: Agentage, owners: Owners, buckets: object): string => {
  try {
    return JSON.stringify(resolveShared(own, owners, buckets));
  } catch (err) {
    return `refused: ${(err as Error).message}`;
  }
};

// A start that the declarations refuse keeps its row: the reason names the key (failed: <why>).
const refused = (message: string) => Object.assign(new Error(message), { code: SHARED_REFUSED });

export const isSharedRefusal = (err: unknown): boolean =>
  (err as { code?: unknown } | undefined)?.code === SHARED_REFUSED;

const targetsOf = (
  id: string,
  dir: string,
  installed: ReadonlyMap<string, Installed>,
  databases: ReturnType<typeof resolveShared>['databases']
): BrokerTargets =>
  Object.fromEntries(
    Object.entries(databases).map(([name, t]) => {
      const ownerDir = t.owner === id ? dir : (installed.get(t.owner)?.dir ?? '');
      const entry = installed.get(t.owner)?.agentage.databases?.[t.name];
      return [name, { ...t, ownerDir, ...(entry && isGlobalDatabase(entry) && { global: true }) }];
    })
  );

const resolved = (pkg: ExtensionPackage, installed: Map<string, Installed>, buckets: object) => {
  try {
    return resolveShared(pkg.agentage, ownersOf(installed), buckets, process.env);
  } catch (err) {
    if (err instanceof UsesError || err instanceof SharedError) throw refused(err.message);
    throw err;
  }
};

// The shared and used values of a start, from the manifests and the files; own values stay as they were.
export const sharedLaunch = async (
  deps: SupervisorDeps,
  id: string,
  dir: string,
  pkg: ExtensionPackage
): Promise<SharedLaunch> => {
  const rows = deps.installed?.();
  const installed = await installedManifests(rows);
  installed.set(id, { agentage: pkg.agentage, dir });
  const conflict = launchConflict(id, installed, [...(rows?.keys() ?? [])]);
  if (conflict) throw refused(conflict);
  const buckets = await readBuckets(deps.configDir);
  // Own values go as before (the child checks them); only shared and used values come from here.
  const others = { settings: { ...buckets.settings, [id]: {} }, secrets: buckets.secrets };
  const r = resolved(pkg, installed, others);
  const databases = targetsOf(id, dir, installed, r.databases);
  const print = printOf(pkg.agentage, ownersOf(installed), buckets);
  return { sharedSettings: r.values.settings, sharedSecrets: r.values.secrets, databases, print };
};

// What a child was given that must never show: its own and its shared or used secret values.
export const allSecrets = (values: Values, shared: SharedLaunch): Record<string, string> => ({
  ...values.secrets,
  ...shared.sharedSecrets,
});
