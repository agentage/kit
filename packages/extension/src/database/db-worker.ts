import { type OpenDatabaseInput } from './open-database.js';
import { DB_OPEN_ENV, inlineExecutor } from './db-executor.js';
import { type DbOutcome } from './broker-protocol.js';
import { type DbCall, NO_MEMORY } from './db-run.js';

// The process of one handle: opens it once, then answers each call in turn; it ends with the daemon.
const executor = inlineExecutor(JSON.parse(process.env[DB_OPEN_ENV] ?? '{}') as OpenDatabaseInput);

// A reply that cannot be copied (no memory left under the data limit) answers TOO_LARGE.
const send = (id: number, outcome: DbOutcome) => {
  try {
    process.send?.({ id, outcome });
  } catch {
    process.send?.({ id, outcome: NO_MEMORY });
  }
};

// Under a data limit (the data service exposes gc) a big reply's memory is freed before the next call.
const collect = () => {
  const { heapTotal, external } = process.memoryUsage();
  if (heapTotal + external > 24 * 2 ** 20) globalThis.gc?.();
};

process.on('message', ({ id, call }: { id: number; call: DbCall }) => {
  void executor.call(call).then((outcome) => (send(id, outcome), collect()));
});
process.on('disconnect', () => process.exit(0));
