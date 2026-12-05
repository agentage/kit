import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DB_WORKER, type ExecutorOf, processExecutor } from '@agentage/extension/internal';
import { type DataConfig } from './config.js';

// jitless: V8 reserves no code space, so the data limit is left to SQLite (90 MB at rest); gc frees replies.
export const workerFlags = (heapMb: number) => [
  '--jitless',
  '--expose-gc',
  '--single-threaded',
  '--max-semi-space-size=1',
  `--max-old-space-size=${heapMb}`,
];

// Each SQLite process starts under the kernel data limit (RLIMIT_DATA) of the settings.
export const executorOf = ({ sqlite }: DataConfig, file = DB_WORKER): ExecutorOf =>
  processExecutor(file, workerFlags(sqlite.heapMb), sqlite.noCap ? undefined : sqlite.capMb);

// The built probe, from dist and from the tests of src alike.
const PROBE = fileURLToPath(new URL('../dist/cap-probe.js', import.meta.url));
const PROBE_INPUT = {
  dataDir: '/',
  ownerId: 'cap-check',
  name: 'cap-check',
  mode: 'read',
} as const;

// A process started the SQLite way must report the cap; anything else (no sh, no limit) is false.
export const capHolds = async (config: DataConfig, probe = PROBE): Promise<boolean> => {
  if (config.sqlite.noCap) return true;
  if (!existsSync('/proc/self/limits')) return false;
  const one = executorOf(config, probe)(PROBE_INPUT);
  try {
    const out = await one.call({ op: 'get', sql: '' });
    return out.ok && out.value === String(config.sqlite.capMb * 2 ** 20);
  } finally {
    await one.close();
  }
};
