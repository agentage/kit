import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { servedTools, toolRecords } from './served-extras.js';
import { shortText } from './short-text.js';

describe('the descriptions a host serves', () => {
  it('keeps a text of 300 characters and cuts a longer one, never inside a character', () => {
    expect(shortText(` ${'x'.repeat(300)}\n`)).toBe('x'.repeat(300));
    expect(shortText('x'.repeat(301))).toBe(`${'x'.repeat(299)}…`);
    expect(shortText(`${'x'.repeat(298)}😀 more`)).toBe(`${'x'.repeat(298)}…`);
  });

  it('gives each tool its own description; the build record has none', () => {
    const tool = (name: string, description: string) => ({
      name,
      spec: { description, input: z.object({}) },
    });
    const tools = [tool('a', 'First'), tool('b', ' ')];
    expect(servedTools('probe', tools)).toEqual([
      { name: 'probe_a', scope: 'probe:read', description: 'First' },
      { name: 'probe_b', scope: 'probe:read' },
    ]);
    expect(toolRecords('probe', tools)[0]).toEqual({ name: 'probe_a', scope: 'probe:read' });
  });
});
