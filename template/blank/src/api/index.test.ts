import { createTestContext, ok, startTestServer } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { create } from './index.js';

describe('GET /api/template/ping', () => {
  it('answers pong with no token', async () => {
    const ctx = createTestContext({ store: false });
    const server = await startTestServer({ create, ctx, caller: null });
    const res = await server.fetch('/api/template/ping');
    expect([res.status, await res.json()]).toEqual([200, ok({ msg: 'pong' })]);
    await server.close();
  });
});
