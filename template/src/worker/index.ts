import { type WorkerContext } from '@agentage/extension';

// One job on a five-field cron: daily at 04:17 UTC.
export function create({ schedule, log }: WorkerContext) {
  schedule('tick', '17 4 * * *', async () => log.info('tick'), { timeout: '30s' });
}
