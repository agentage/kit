import { createTestContext } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { create } from './index.js';

describe('agentage ping', () => {
  it('prints the answer of the api route /ping', async () => {
    const ctx = createTestContext({ args: {}, client: { api: async () => ({ msg: 'pong' }) } });
    await create(ctx).ping();
    expect(ctx.calls).toEqual([{ kind: 'api', method: 'get', path: '/ping' }]);
    expect(ctx.output).toEqual({ stdout: ['pong'], stderr: [] });
  });
});
