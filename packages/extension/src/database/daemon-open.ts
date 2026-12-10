import { type DatabaseType } from '../manifest/share.schema.js';
import { type DatabaseMode } from '../shared/shared.types.js';
import { type OpenDatabaseInput } from './open-database.js';

// The data service's default file cap (AGENTAGE_DATA_SQLITE_FILE_BYTES): over it a write is QUOTA.
export const DAEMON_FILE_BYTES = 2 ** 30;

// What one child may open, by the name its ctx.db() takes: fixed by the manifests at its launch.
export interface DaemonTarget {
  owner: string;
  name: string;
  mode: DatabaseMode;
  ownerDir: string;
  // A global database lives in the _global folder, not in the user's.
  global?: boolean;
  // The local engine the owner declared, set only when it is not sqlite.
  type?: DatabaseType;
}

// The rules of the data service: an own database opens as write (schema only by migrations).
export const daemonOpenInput = (
  dataDir: string,
  target: DaemonTarget,
  user?: string
): OpenDatabaseInput => ({
  dataDir,
  ownerId: target.owner,
  ownerDir: target.ownerDir,
  name: target.name,
  mode: target.mode === 'own' ? 'write' : target.mode,
  maxBytes: DAEMON_FILE_BYTES,
  ...(target.global && { global: true }),
  ...(target.type === 'postgres' && { type: target.type }),
  ...(user !== undefined && { user }),
});
