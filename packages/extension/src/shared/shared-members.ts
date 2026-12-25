import { type SettingValue } from '../context/context.js';
import { type Secrets } from '../context/secrets.js';
import { camelName } from '../manifest/primitives.schema.js';
import { isSharedKey, parseQualifiedKey, SHARED_OWNER } from '../manifest/qualified-key.js';
import { databaseModes, ownKey, ownSecretNames, secretNamesOf, type Agentage } from './declared.js';
import { SharedError } from './shared-error.js';
import { type Database, type DatabaseProvider, type Shared } from './shared.types.js';

// The shared.<key> and used <owner>.<key> values a host resolved; own values are in settings and secrets.
export interface SharedValues {
  settings?: Readonly<Record<string, SettingValue>>;
  secrets?: Readonly<Record<string, string>>;
}

export interface MembersInput {
  id: string;
  // The own manifest; left out (a test outside an extension), every key reads from the values.
  agentage?: Agentage;
  settings: Readonly<Record<string, SettingValue>>;
  secrets: Secrets;
  values?: SharedValues;
  databases?: DatabaseProvider;
}

type Kind = 'setting' | 'secret';

const FIELD = { setting: 'settings', secret: 'secrets' } as const;

const undeclared = (kind: Kind, key: string, entry: string, uses: boolean) =>
  new SharedError(
    'UNDECLARED',
    `${kind} ${key}: add "${entry}" to agentage.${uses ? 'uses.' : ''}${FIELD[kind]} in package.json`
  );

const noValue = (kind: Kind, key: string) =>
  new SharedError('NO_VALUE', `${kind} ${key}: declared, but the host gave no value`);

const parsed = (kind: Kind, key: string) => {
  try {
    return parseQualifiedKey(key);
  } catch {
    throw new SharedError('UNDECLARED', `${kind} ${key}: not <owner>.<key>`);
  }
};

// An empty string, false and 0 are setting values; only an absent one is NO_VALUE.
const present = <T>(kind: Kind, key: string, value: T | undefined): T => {
  if (value === undefined || (kind === 'secret' && value === '')) throw noValue(kind, key);
  return value;
};

const listed = (input: MembersInput, kind: Kind, key: string): boolean => {
  const a = input.agentage;
  if (!a) return true;
  const own = kind === 'setting' ? Object.keys(a.settings ?? {}) : secretNamesOf(a);
  if (isSharedKey(key)) return own.includes(key);
  return (a.uses?.[FIELD[kind]] ?? []).includes(key);
};

const ownSetting = (input: MembersInput, key: string, bare: string): SettingValue => {
  const a = input.agentage;
  if (a && (isSharedKey(bare) || !ownKey(a.settings, bare)))
    throw undeclared('setting', key, bare, false);
  return present(
    'setting',
    key,
    ownKey(input.settings, bare) ?? ownKey(a?.settings, bare)?.default
  );
};

const settingOf =
  (input: MembersInput) =>
  (key: string): SettingValue => {
    const { owner, key: bare } = parsed('setting', key);
    if (owner === input.id) return ownSetting(input, key, bare);
    if (!listed(input, 'setting', key))
      throw undeclared('setting', key, key, owner !== SHARED_OWNER);
    const fallback =
      owner === SHARED_OWNER ? ownKey(input.agentage?.settings, key)?.default : undefined;
    return present('setting', key, ownKey(input.values?.settings, key) ?? fallback);
  };

const ownSecret = (input: MembersInput, key: string, bare: string): string | undefined => {
  const a = input.agentage;
  if (a && !ownSecretNames(a).includes(bare)) throw undeclared('secret', key, bare, false);
  const values = (input.secrets ?? {}) as Record<string, string | undefined>;
  const name = camelName(bare);
  const value = ownKey(values, name);
  // A host sets the key of an optional secret with no value to undefined.
  if (value === undefined && Object.hasOwn(values, name)) return undefined;
  return present('secret', key, value);
};

const secretOf =
  (input: MembersInput) =>
  (key: string): string | undefined => {
    const { owner, key: bare } = parsed('secret', key);
    if (owner === input.id) return ownSecret(input, key, bare);
    if (!listed(input, 'secret', key)) throw undeclared('secret', key, key, owner !== SHARED_OWNER);
    return present('secret', key, ownKey(input.values?.secrets, key));
  };

const dbOf =
  (input: MembersInput) =>
  (name: string): Database => {
    const a = input.agentage;
    if (a && !Object.hasOwn(databaseModes(a), name)) {
      const entry = name.includes('.') ? 'uses.databases' : 'databases';
      throw new SharedError('UNDECLARED', `database ${name}: add it to agentage.${entry}`);
    }
    if (!input.databases)
      throw new SharedError(
        'UNAVAILABLE',
        `database ${name}: this host serves no database: no daemon channel and no data service (AGENTAGE_DATA_URL)`
      );
    return input.databases(name);
  };

// The same five members on every ctx: the part's, the command's and the test's.
export const sharedMembers = (input: MembersInput): Shared => ({
  settings: input.settings,
  secrets: input.secrets,
  setting: settingOf(input),
  secret: secretOf(input) as Shared['secret'],
  db: dbOf(input) as Shared['db'],
});
