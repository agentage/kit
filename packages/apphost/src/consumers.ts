import { type Entries, summary } from './entries.js';
import { halt, hold } from './gate.js';
import { installedManifests, ownersOf, readBuckets } from './installed.js';
import { printOf } from './shared-launch.js';
import { startEntry, type Entry, type SupervisorDeps } from './supervisor.js';

type Prints = Map<string, string>;

// What a child of id would be given: own, shared and used values and databases, or why it fails.
const printsOf = async (deps: SupervisorDeps, entries: Entries): Promise<Prints> => {
  const installed = await installedManifests(entries);
  const buckets = await readBuckets(deps.configDir).catch(() => undefined);
  const prints: Prints = new Map();
  if (!buckets) return prints;
  const owners = ownersOf(installed);
  for (const [id, one] of installed) {
    if (entries.get(id)?.install.enabled === false) continue;
    prints.set(id, printOf(one.agentage, owners, buckets));
  }
  return prints;
};

// A swap with the gate held: requests wait, then go to the new child, or it is failed with why.
const restart = async (deps: SupervisorDeps, entry: Entry): Promise<void> => {
  const release = hold(entry);
  try {
    await halt(entry, deps.drainMs);
    deps.log.info('extension restarts: its shared or used values changed', { id: entry.id });
    // A failed row gets one start: its own exits still count, so a crash does not loop.
    await startEntry(deps, entry, entry.state !== 'failed');
  } finally {
    release();
  }
};

export interface Restarted<T> {
  value: T;
  restarted: ReturnType<typeof summary>[];
}

// D125: a change of values or owners restarts each other row whose resolved values changed.
export const withRestarts = async <T>(
  deps: SupervisorDeps,
  entries: Entries,
  self: string | undefined,
  change: () => Promise<T>
): Promise<Restarted<T>> => {
  const before = await printsOf(deps, entries);
  const value = await change();
  const after = await printsOf(deps, entries);
  // A row is compared with what its last start resolved: a reload edits the files first.
  const was = (id: string) => entries.get(id)?.launched ?? before.get(id);
  const ids = [...after].filter(
    ([id, print]) => id !== self && was(id) !== undefined && was(id) !== print
  );
  const restarted = [];
  for (const [id] of ids) {
    const entry = entries.get(id);
    if (!entry) continue;
    await restart(deps, entry);
    restarted.push(summary(entry));
  }
  return { value, restarted };
};
