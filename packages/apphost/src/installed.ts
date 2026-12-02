import { type ExtensionPackage, readManifest } from '@agentage/extension/internal';
import { readRows } from './daemon-files.js';
import { type Entries } from './entries.js';

export type Agentage = ExtensionPackage['agentage'];

export interface Installed {
  agentage: Agentage;
  dir: string;
}

const manifestAt = (dir: string) => readManifest(dir).catch(() => undefined);

// The manifest of each row with a folder, in installation.json order; an unreadable one is left out.
export const installedManifests = async (entries?: Entries): Promise<Map<string, Installed>> => {
  const found = new Map<string, Installed>();
  for (const entry of entries?.values() ?? []) {
    const dir = entry.dir ?? entry.install.source;
    const pkg = dir ? await manifestAt(dir) : undefined;
    if (dir && pkg) found.set(entry.id, { agentage: pkg.agentage, dir });
  }
  return found;
};

export const ownersOf = (installed: ReadonlyMap<string, Installed>): Map<string, Agentage> =>
  new Map([...installed].map(([id, one]) => [id, one.agentage]));

export interface Buckets {
  settings: Record<string, Record<string, unknown>>;
  secrets: Record<string, Record<string, string>>;
}

// Both value files whole: by owner (an id or `shared`), then by bare key.
export const readBuckets = async (configDir: string): Promise<Buckets> => ({
  settings: await readRows(configDir, 'settings'),
  secrets: (await readRows(configDir, 'secrets')) as Buckets['secrets'],
});
