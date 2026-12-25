import { describe, expect, it } from 'vitest';
import { AgentRowSchema } from './agent-row.schema.js';

const ROW = {
  id: 'notes/ask',
  name: 'ask',
  title: 'Ask',
  description: 'Asks',
  tools: ['notes_search'],
  model: 'balanced',
  surface: { cli: true, panel: false, tool: false },
  hash: `sha256:${'a'.repeat(64)}`,
};

describe('AgentRowSchema', () => {
  it('carries cloud, false for a row that does not say', () => {
    expect(AgentRowSchema.parse(ROW).cloud).toBe(false);
    expect(AgentRowSchema.parse({ ...ROW, cloud: true }).cloud).toBe(true);
    expect(AgentRowSchema.safeParse({ ...ROW, cloud: 'yes' }).success).toBe(false);
  });
});
