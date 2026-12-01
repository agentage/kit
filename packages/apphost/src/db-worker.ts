import { type OpenDatabaseInput } from '@agentage/extension/internal';
import { DB_OPEN_ENV, inlineExecutor } from './db-executor.js';
import { type DbCall } from './db-run.js';

// The process of one handle: opens it once, then answers each call in turn; it ends with the daemon.
const executor = inlineExecutor(JSON.parse(process.env[DB_OPEN_ENV] ?? '{}') as OpenDatabaseInput);

process.on('message', ({ id, call }: { id: number; call: DbCall }) => {
  void executor.call(call).then((outcome) => process.send?.({ id, outcome }));
});
process.on('disconnect', () => process.exit(0));
