import { fail, type Setting } from '@agentage/extension/internal';
import { type Entries } from './entries.js';
import {
  installedManifests,
  readBuckets,
  type Agentage,
  type Buckets,
  type Installed,
} from './installed.js';
import { firstConflict, secretDeclarers, settingDeclarers } from './shared-declared.js';

const SHARED = 'shared';

const has = (bucket: Record<string, unknown> | undefined, key: string) =>
  bucket !== undefined && Object.hasOwn(bucket, key);

const isShared = (key: string) => key.startsWith(`${SHARED}.`);

const settingRow = (
  key: string,
  s: Setting,
  stored: Record<string, unknown> | undefined,
  bare: string
) => ({
  key,
  type: s.type,
  ...(s.enum && { enum: s.enum }),
  value: has(stored, bare) ? stored?.[bare] : s.default,
  source: has(stored, bare) ? ('set' as const) : ('default' as const),
  ...(s.share && { share: s.share }),
});

const secretOf = (s: NonNullable<Agentage['secrets']>[number]) =>
  typeof s === 'string' ? { name: s } : { name: s.name, share: s.share };

// One extension's own keys: never a shared.<key>, which the shared owner lists. A secret: set or not.
const ownRows = (id: string, a: Agentage, b: Buckets) => ({
  owner: id,
  settings: Object.entries(a.settings ?? {})
    .filter(([key]) => !isShared(key))
    .map(([key, s]) => settingRow(`${id}.${key}`, s, b.settings[id], key)),
  secrets: (a.secrets ?? [])
    .map(secretOf)
    .filter(({ name }) => !isShared(name))
    .map(({ name, share }) => ({
      key: `${id}.${name}`,
      set: has(b.secrets[id], name),
      ...(share && { share }),
    })),
});

const sharedKeys = (installed: ReadonlyMap<string, Installed>, field: 'settings' | 'secrets') => {
  const keys = [...installed.values()].flatMap(({ agentage }) =>
    field === 'settings'
      ? Object.keys(agentage.settings ?? {})
      : (agentage.secrets ?? []).map((s) => secretOf(s).name)
  );
  return [...new Set(keys.filter(isShared))].sort();
};

// shared.<key>: the value stored, else the first declarer's default; declaredBy names every declarer.
const sharedRows = (installed: ReadonlyMap<string, Installed>, b: Buckets) => ({
  owner: SHARED,
  settings: sharedKeys(installed, 'settings').map((key) => {
    const declarers = settingDeclarers(installed, key);
    const row = settingRow(
      key,
      (declarers[0] as { setting: Setting }).setting,
      b.settings[SHARED],
      key.slice(7)
    );
    const conflict = firstConflict(key, declarers);
    return { ...row, declaredBy: declarers.map((d) => d.id), ...(conflict && { conflict }) };
  }),
  secrets: sharedKeys(installed, 'secrets').map((key) => ({
    key,
    set: has(b.secrets[SHARED], key.slice(7)),
    declaredBy: secretDeclarers(installed, key),
  })),
});

// GET /host/values[?owner=]: keys, types, values and sources; a secret is only its name and set state.
export const listValues = async (configDir: string, entries: Entries, owner?: string) => {
  const installed = await installedManifests(entries);
  const buckets = await readBuckets(configDir);
  const rows = [
    ...[...installed].map(([id, one]) => ownRows(id, one.agentage, buckets)),
    sharedRows(installed, buckets),
  ];
  if (owner === undefined) return rows;
  const one = rows.filter((row) => row.owner === owner);
  if (!one.length) throw fail('NOT_FOUND', `${owner} is not installed`);
  return one;
};
