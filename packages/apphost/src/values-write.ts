import { parse } from '@agentage/extension/internal';
import { withRestarts } from './consumers.js';
import { changeRows, readRows, type Rows, type ValueKind } from './daemon-files.js';
import { type Entries } from './entries.js';
import { installedManifests } from './installed.js';
import {
  checkedPatch,
  type CheckedPatch,
  type Patches,
  QualifiedPatchSchema,
} from './patch-values.js';
import { type SupervisorDeps } from './supervisor.js';

const bucketWith = (bucket: Record<string, unknown> = {}, keys: Record<string, unknown>) => {
  const next = { ...bucket };
  for (const [key, value] of Object.entries(keys)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
};

// An emptied bucket is no row, as valuesOf reads an owner the file does not name.
const patched = (rows: Rows, patches: Patches): Rows => {
  if (!Object.keys(patches).length) return rows;
  const next = { ...rows };
  for (const [owner, keys] of Object.entries(patches)) {
    const bucket = bucketWith(next[owner], keys);
    if (Object.keys(bucket).length) next[owner] = bucket;
    else delete next[owner];
  }
  return next;
};

const write = (deps: SupervisorDeps, kind: ValueKind, change: (rows: Rows) => Rows) =>
  changeRows(deps.configDir, kind, change, deps.lockMs);

// settings.json, then secrets.json; a failed second write puts the first one back.
const writePatch = async (deps: SupervisorDeps, patch: CheckedPatch): Promise<void> => {
  const was = await readRows(deps.configDir, 'settings');
  await write(deps, 'settings', (rows) => patched(rows, patch.settings));
  await write(deps, 'secrets', (rows) => patched(rows, patch.secrets)).catch(
    async (err: unknown) => {
      await write(deps, 'settings', () => was).catch(() => deps.unsynced.add('shared'));
      throw err;
    }
  );
};

// PATCH /host/values: checked whole, written, then the owner and each consumer whose values changed restart.
export const patchValues = async (deps: SupervisorDeps, entries: Entries, body: unknown) => {
  const patch = checkedPatch(
    await installedManifests(entries),
    parse(QualifiedPatchSchema, body, 'Invalid body')
  );
  const done = await withRestarts(deps, entries, undefined, () => writePatch(deps, patch));
  return { changed: patch.keys, restarted: done.restarted };
};
