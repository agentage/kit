import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { parseDatabaseUse, parseQualifiedKey } from '../../manifest/qualified-key.js';
import { ownKey } from '../../shared/declared.js';

export type Agentage = ExtensionPackage['agentage'];

export type UsesErrorCode = 'OWNER_NOT_FOUND' | 'KEY_NOT_FOUND' | 'NOT_SHARED' | 'WRITE_ON_READ';

export class UsesError extends Error {
  override readonly name = 'UsesError';

  constructor(
    readonly code: UsesErrorCode,
    readonly entry: string,
    message: string
  ) {
    super(`uses ${entry}: ${message}`);
  }
}

const ownerOf = (owners: ReadonlyMap<string, Agentage>, owner: string, entry: string) => {
  const found = owners.get(owner);
  if (!found) throw new UsesError('OWNER_NOT_FOUND', entry, `no extension ${owner} is installed`);
  return found;
};

const checkSetting = (owners: ReadonlyMap<string, Agentage>, entry: string): void => {
  const { owner, key } = parseQualifiedKey(entry);
  const setting = ownKey(ownerOf(owners, owner, entry).settings, key);
  if (!setting) throw new UsesError('KEY_NOT_FOUND', entry, `${owner} has no setting ${key}`);
  if (setting.share !== 'read') {
    throw new UsesError('NOT_SHARED', entry, `${owner} does not share setting ${key}`);
  }
};

const checkSecret = (owners: ReadonlyMap<string, Agentage>, entry: string): void => {
  const { owner, key } = parseQualifiedKey(entry);
  const secrets = ownerOf(owners, owner, entry).secrets ?? [];
  const secret = secrets.find((s) => (typeof s === 'string' ? s : s.name) === key);
  if (!secret) throw new UsesError('KEY_NOT_FOUND', entry, `${owner} has no secret ${key}`);
  if (typeof secret === 'string' || secret.share !== 'read') {
    throw new UsesError('NOT_SHARED', entry, `${owner} does not share secret ${key}`);
  }
};

const checkDatabase = (owners: ReadonlyMap<string, Agentage>, entry: string): void => {
  const { owner, name, write } = parseDatabaseUse(entry);
  const database = ownKey(ownerOf(owners, owner, entry).databases, name);
  if (!database) throw new UsesError('KEY_NOT_FOUND', entry, `${owner} has no database ${name}`);
  if (!database.share) {
    throw new UsesError('NOT_SHARED', entry, `${owner} does not share database ${name}`);
  }
  if (write && database.share === 'read') {
    throw new UsesError('WRITE_ON_READ', entry, `${owner} shares database ${name} to read only`);
  }
};

// Each used key exists in its owner's manifest, and the owner shares it as far as the use asks.
export const checkUses = (own: Agentage, owners: ReadonlyMap<string, Agentage>): void => {
  for (const entry of own.uses?.settings ?? []) checkSetting(owners, entry);
  for (const entry of own.uses?.secrets ?? []) checkSecret(owners, entry);
  for (const entry of own.uses?.databases ?? []) checkDatabase(owners, entry);
};

export const usedOwners = (own: Agentage): string[] => {
  const uses = own.uses ?? {};
  const keys = [...(uses.settings ?? []), ...(uses.secrets ?? [])].map(
    (entry) => parseQualifiedKey(entry).owner
  );
  const dbs = (uses.databases ?? []).map((entry) => parseDatabaseUse(entry).owner);
  return [...new Set([...keys, ...dbs])].sort();
};
