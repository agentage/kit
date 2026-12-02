import { z } from 'zod';
import {
  fits,
  type Setting,
  fail,
  type ExtensionPackage,
  isSharedKey,
  parseQualifiedKey,
  readManifest,
} from '@agentage/extension/internal';
import { type Installed } from './installed.js';
import {
  conflictRefusal,
  firstConflict,
  secretDeclarers,
  settingDeclarers,
} from './shared-declared.js';

const SHARED_OWNER = 'shared';

const ownKey = <T>(record: Readonly<Record<string, T>> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

const PARSE: Record<string, (text: string) => unknown> = {
  number: (t) => (/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t) ? Number(t) : t),
  integer: (t) => (/^-?\d+$/.test(t) ? Number(t) : t),
  boolean: (t) => (t === 'true' ? true : t === 'false' ? false : t),
};

const refused = (key: string, message: string) =>
  fail('VALIDATION_ERROR', `setting ${key}: ${message}`, { code: 'INVALID_SETTING' });

const notValid = (setting: Setting, given: unknown, value: unknown) => {
  const shown = JSON.stringify(given) ?? String(given);
  const typed = setting.enum && fits({ ...setting, enum: undefined }, value);
  return typed
    ? `${shown} is not one of ${setting.enum?.join(', ')}`
    : `${shown} is not a valid ${setting.type}`;
};

const valueOf = (key: string, setting: Setting | undefined, given: unknown) => {
  if (!setting) throw refused(key, 'not declared in the manifest');
  const value = typeof given === 'string' ? (PARSE[setting.type]?.(given) ?? given) : given;
  if (!fits(setting, value)) throw refused(key, notValid(setting, given, value));
  return value;
};

// Only a secret the package declares: the name becomes a file name in the child's folder.
const checkSecrets = (pkg: ExtensionPackage, names: string[], id: string): void => {
  const known = (pkg.agentage.secrets ?? []).map((s) => (typeof s === 'string' ? s : s.name));
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length)
    throw fail('VALIDATION_ERROR', `${id} declares no secret ${unknown.join(', ')}`);
};

interface GivenValues {
  settings?: Record<string, unknown>;
  secrets?: Record<string, string>;
}

// The secret names checked, and each setting a client sent as text (`limit=5`) in its declared type.
export const checkedSettings = async (dir: string | undefined, given: GivenValues, id: string) => {
  const settings = given.settings ?? {};
  const names = Object.keys(given.secrets ?? {});
  if (!names.length && !Object.keys(settings).length) return settings;
  if (!dir) throw fail('VALIDATION_ERROR', `${id} has no package yet: install it first`);
  const pkg = await readManifest(dir);
  checkSecrets(pkg, names, id);
  const declared = pkg.agentage.settings ?? {};
  const typed = Object.entries(settings).map(([key, v]) => [key, valueOf(key, declared[key], v)]);
  return Object.fromEntries(typed) as Record<string, unknown>;
};

// D125.8: qualified keys, <id>.<key> or shared.<key>; null unsets the stored value.
export const QualifiedPatchSchema = z.strictObject({
  settings: z.record(z.string(), z.unknown()).optional(),
  secrets: z.record(z.string(), z.string().min(1).nullable()).optional(),
});

export type QualifiedPatch = z.infer<typeof QualifiedPatchSchema>;

// By owner (an id or shared), then by bare key: the value, or null to unset.
export type Patches = Record<string, Record<string, unknown>>;

export interface CheckedPatch {
  settings: Patches;
  secrets: Patches;
  keys: string[];
}

const badSecret = (key: string, message: string) =>
  fail('VALIDATION_ERROR', `secret ${key}: ${message}`, { code: 'INVALID_SECRET' });

const ownerOf = (kind: 'setting' | 'secret', qualified: string) => {
  try {
    return parseQualifiedKey(qualified);
  } catch {
    const why = 'not <owner>.<key> (an extension id or shared)';
    throw kind === 'setting' ? refused(qualified, why) : badSecret(qualified, why);
  }
};

const installedOf = (
  installed: ReadonlyMap<string, Installed>,
  owner: string,
  say: () => Error
) => {
  const one = installed.get(owner);
  if (!one) throw say();
  return one.agentage;
};

// The declaration a value must fit: the owner's own, or the one all declarers of shared.<key> agree on.
const declarationOf = (installed: ReadonlyMap<string, Installed>, qualified: string) => {
  const { owner, key } = ownerOf('setting', qualified);
  if (owner === SHARED_OWNER) {
    const declarers = settingDeclarers(installed, qualified);
    const conflict = firstConflict(qualified, declarers);
    if (conflict) throw conflictRefusal(conflict);
    return { owner, key, setting: declarers[0]?.setting };
  }
  const own = installedOf(installed, owner, () => refused(qualified, `${owner} is not installed`));
  const setting = isSharedKey(key) ? undefined : ownKey(own.settings, key);
  return { owner, key, setting };
};

const checkSecret = (installed: ReadonlyMap<string, Installed>, qualified: string) => {
  const { owner, key } = ownerOf('secret', qualified);
  const declared =
    owner === SHARED_OWNER
      ? secretDeclarers(installed, qualified).length > 0
      : !isSharedKey(key) &&
        (
          installedOf(installed, owner, () => badSecret(qualified, `${owner} is not installed`))
            .secrets ?? []
        ).some((s) => (typeof s === 'string' ? s : s.name) === key);
  if (!declared) throw badSecret(qualified, 'not declared by an installed extension');
  return { owner, key };
};

const put = (patches: Patches, owner: string, key: string, value: unknown) =>
  void (patches[owner] = { ...patches[owner], [key]: value });

// Every key checked against the installed manifests before anything is written.
export const checkedPatch = (
  installed: ReadonlyMap<string, Installed>,
  patch: QualifiedPatch
): CheckedPatch => {
  const out: CheckedPatch = { settings: {}, secrets: {}, keys: [] };
  for (const [qualified, given] of Object.entries(patch.settings ?? {})) {
    const { owner, key, setting } = declarationOf(installed, qualified);
    put(out.settings, owner, key, given === null ? null : valueOf(qualified, setting, given));
    out.keys.push(qualified);
  }
  for (const [qualified, given] of Object.entries(patch.secrets ?? {})) {
    const { owner, key } = checkSecret(installed, qualified);
    put(out.secrets, owner, key, given);
    out.keys.push(qualified);
  }
  return out;
};
