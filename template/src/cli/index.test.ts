import { createTestContext } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { create } from './index.js';

describe('agentage notes', () => {
  it('prints my notes as a table, read through the api', async () => {
    const note = { id: 1, text: 'hi', createdAt: '2026-01-01T00:00:00.000Z' };
    const ctx = createTestContext({ args: {}, client: { api: async () => [note] } });
    await create(ctx).notes();
    expect(ctx.calls).toEqual([{ kind: 'api', method: 'get', path: '/notes' }]);
    expect(ctx.output.stdout).toHaveLength(2);
    expect(ctx.output.stdout[1]).toContain('hi');
  });

  it('says so when there is no note', async () => {
    const ctx = createTestContext({ args: {}, client: { api: async () => [] } });
    await create(ctx).notes();
    expect(ctx.output).toEqual({ stdout: ['no notes yet'], stderr: [] });
    expect(ctx.exitCode).toBeUndefined();
  });
});
