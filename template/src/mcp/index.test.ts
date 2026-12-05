import { createTestContext, startTestMcp } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { create } from './index.js';

describe('template_ping', () => {
  it('answers pong', async () => {
    const ctx = createTestContext({ store: false });
    const server = await startTestMcp({ create, ctx });
    expect(await server.call('ping', {})).toEqual({ msg: 'pong' });
    await server.close();
  });
});
