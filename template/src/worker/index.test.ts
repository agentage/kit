import { createTestContext, type Store } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { create } from './index.js';

describe('worker count-notes', () => {
  it('runs daily at 04:17 with a 30 s timeout', () => {
    const ctx = createTestContext({ store: false });
    create(ctx);
    expect(ctx.jobs).toEqual([
      { name: 'count-notes', cron: '17 4 * * *', options: { timeout: '30s' } },
    ]);
  });

  it('logs a skip when the extension has no store', async () => {
    const ctx = createTestContext({ store: false });
    create(ctx);
    const run = await ctx.runJob('count-notes');
    expect(run).toMatchObject({ status: 'ok', log: 'info no store, no count\n' });
  });

  it('logs the count of the notes table when the manifest keeps the store', async () => {
    const ctx = createTestContext({ extension: { store: 'postgres' } });
    const store = { query: async () => ({ rows: [{ n: 3 }] }) } as unknown as Store;
    create({ ...ctx, store });
    const run = await ctx.runJob('count-notes');
    expect(run).toMatchObject({ status: 'ok', log: expect.stringContaining('notes') });
  });
});
