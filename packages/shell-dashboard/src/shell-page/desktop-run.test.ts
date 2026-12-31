import { describe, expect, it } from 'vitest';
import { knowsRun } from './desktop-run.js';

describe('knowsRun', () => {
  it.each([
    ['Mozilla/5.0 agentage-desktop/0.2.3', true],
    ['Mozilla/5.0 agentage-desktop/0.2.10', true],
    ['Mozilla/5.0 agentage-desktop/0.3.0', true],
    ['Mozilla/5.0 agentage-desktop/1.0.0', true],
    ['Mozilla/5.0 agentage-desktop/0.2.2', false],
    ['Mozilla/5.0 agentage-desktop/next', false],
    ['Mozilla/5.0 Chrome/140.0.0', false],
  ])('%s: %s', (agent, known) => expect(knowsRun(agent)).toBe(known));
});
