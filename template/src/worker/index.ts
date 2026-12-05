import { type WorkerContext } from '@agentage/extension';

// Counts the notes once a day; it needs the store part, and logs a skip without it.
export function create({ schedule, log, store, extension }: WorkerContext) {
  schedule(
    'count-notes',
    '17 4 * * *',
    async () => {
      if (!extension.store) return log.info('no store, no count');
      const { rows } = await store.query<{ n: number }>('select count(*)::int as n from notes');
      log.info('notes', { count: rows[0]?.n ?? 0 });
    },
    { timeout: '30s' }
  );
}
