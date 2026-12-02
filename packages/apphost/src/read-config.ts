import { type ExtensionPackage, readManifest } from '@agentage/extension/internal';
import { readRows, type Rows } from './daemon-files.js';
import { readInstallationRows, type InstallEntry } from './installation.js';

// By owner (an extension id, or `shared`), then by bare key.
export type SettingRows = Rows;
// By owner, then by bare secret name; secrets.json is 0600 and these are the stored values.
export type SecretRows = Record<string, Record<string, string>>;

export interface InstalledExtension {
  id: string;
  version?: string;
  enabled: boolean;
  // The package folder the manifest was read from.
  dir: string;
  manifest: ExtensionPackage;
}

export const readSettings = (configDir: string): Promise<SettingRows> =>
  readRows(configDir, 'settings');

export const readSecrets = async (configDir: string): Promise<SecretRows> =>
  (await readRows(configDir, 'secrets')) as SecretRows;

// A row installed by version has no folder in installation.json: the caller maps it, as the daemon's installer does.
export type FolderOf = (row: InstallEntry) => string | undefined;

const sourceOf: FolderOf = (row) => row.source;

const found = async (row: InstallEntry, folderOf: FolderOf): Promise<InstalledExtension[]> => {
  const dir = folderOf(row);
  const manifest = dir ? await readManifest(dir).catch(() => undefined) : undefined;
  if (!dir || !manifest) return [];
  return [{ id: row.id, version: row.version, enabled: row.enabled !== false, dir, manifest }];
};

// Read only, the daemon's own readers: a row with no folder or no readable manifest is left out.
export const readInstalledExtensions = async (
  configDir: string,
  folderOf: FolderOf = sourceOf
): Promise<InstalledExtension[]> => {
  const rows = await readInstallationRows(configDir);
  return (await Promise.all(rows.map((row) => found(row, folderOf)))).flat();
};
