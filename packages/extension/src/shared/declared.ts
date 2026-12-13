import { type DatabaseDeclaration, type DatabaseType } from '../manifest/share.schema.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { isSharedKey, parseDatabaseUse, qualify } from '../manifest/qualified-key.js';
import { type DatabaseMode } from './shared.types.js';
import { type WorkerAsk } from '../manifest/worker-ask.schema.js';

export type Agentage = ExtensionPackage['agentage'];

// A key such as `constructor` is never read off the prototype.
export const ownKey = <T>(record: Readonly<Record<string, T>> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

export const secretNamesOf = (agentage: Agentage): string[] =>
  (agentage.secrets ?? []).map((s) => (typeof s === 'string' ? s : s.name));

// The own secret names a part may mount: never a shared.<name>.
export const ownSecretNames = (agentage: Agentage): string[] =>
  secretNamesOf(agentage).filter((name) => !isSharedKey(name));

export const sharedSecretNames = (agentage: Agentage): string[] =>
  secretNamesOf(agentage).filter(isSharedKey);

// Every database a ctx may open, by the name ctx.db() takes: own bare, used <owner>.<name>.
export const databaseModes = (agentage: Agentage): Record<string, DatabaseMode> => {
  const own = Object.keys(agentage.databases ?? {}).map((name) => [name, 'own'] as const);
  const used = (agentage.uses?.databases ?? []).map((entry) => {
    const { owner, name, write } = parseDatabaseUse(entry);
    return [qualify(owner, name), write ? 'write' : 'read'] as const;
  });
  return Object.fromEntries([...own, ...used]);
};

// The engine the entry names for a host kind; sqlite when it names none.
export const databaseTypeOf = (
  entry: DatabaseDeclaration,
  host: 'local' | 'cloud'
): DatabaseType => (typeof entry.type === 'object' ? entry.type[host] : (entry.type ?? 'sqlite'));

// true when the manifest declares work with no caller present: `system: true` or a grant object.
export const isSystemExtension = (agentage: Agentage): boolean => Boolean(agentage.system);

// The grant of the object form; undefined for `system: true`, false or no key.
export const systemGrantOf = (agentage: Agentage) =>
  typeof agentage.system === 'object' ? agentage.system : undefined;

// A global database holds data of no user; any other holds the data of users.
export const isGlobalDatabase = (entry: DatabaseDeclaration): boolean => entry.global === true;

// A git database on the cloud that admits a push which is not a fast-forward. The key counts there only.
export const isForceDatabase = (entry: DatabaseDeclaration): boolean =>
  entry.force === true && databaseTypeOf(entry, 'cloud') === 'git';

// The qualified secret names a host fills beside the own ones: shared.<name> and used.
export const qualifiedSecretNames = (agentage: Agentage): string[] => [
  ...sharedSecretNames(agentage),
  ...(agentage.uses?.secrets ?? []),
];

// The worker's own-service ask, normalized; undefined unless parts.worker says own: true.
export const workerAskOf = (agentage: Agentage): WorkerAsk | undefined => {
  const worker = agentage.parts.worker;
  if (typeof worker !== 'object' || worker.own !== true) return undefined;
  return { own: true, ...(worker.work && { work: worker.work }), egress: worker.egress ?? [] };
};
