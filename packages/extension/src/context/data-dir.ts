import { mkdirSync } from 'node:fs';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { declaresGitDatabase, storeOf } from '../manifest/parts.js';

// ctx.dataDir: the host's folder of the extension (AGENTAGE_DATA_DIR) for a package with a git
// database and no postgres or clickhouse store (their PGlite or files may use the same folder).
export const dataDirFor = (pkg: ExtensionPackage, dataDir?: string): string | undefined => {
  const store = storeOf(pkg);
  if (!dataDir || !declaresGitDatabase(pkg) || (store && store !== 'git')) return undefined;
  mkdirSync(dataDir, { recursive: true });
  return dataDir;
};
