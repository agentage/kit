import { describe, expect, it, vi } from 'vitest';
import { type PartClient, type PartResult } from '@agentage/extension/internal';
import { cloudLog } from '../cloud-host.js';
import { type Visibility } from './caller-view.js';
import { instructionsFor } from './gateway-instructions.js';
import { GATEWAY_LIMITS } from './limits.js';
import { createKeptAnswers, createSourceLists } from './source-lists.js';

type Texts = Record<string, string | undefined>;

const FAILED = { ok: false, kind: 'timeout' } as const;

const setup = (texts: Texts, view?: Visibility) => {
  const lines: string[] = [];
  const instructionsOf = vi.fn(async ({ id }: { id: string }): Promise<PartResult<string>> => {
    const value = texts[id];
    return value === undefined ? FAILED : { ok: true, value };
  });
  const unused = async () => FAILED;
  const client: PartClient = { listTools: unused, callTool: unused, instructionsOf };
  const seen = { known: new Set(Object.keys(texts)), ask: async () => undefined };
  const deps = {
    sources: Object.keys(texts),
    view: view && { ...seen, id: 'eye', views: async () => view },
    targetOf: (id: string) => ({ id, url: 'http://part' }),
    lists: createSourceLists(),
    texts: createKeptAnswers<string>(),
    client,
    log: cloudLog('0.0.0', (line) => lines.push(line)),
  };
  // auth gives no token of `closed`.
  const tokenOf = async (id: string) => (id === 'closed' ? undefined : 'tok');
  const read = (key = 'k') => instructionsFor(deps, { key, sub: () => 'u1', tokenOf });
  return { read, instructionsOf, lines };
};

describe('the instructions of the merged endpoint', () => {
  it('joins those of the sources by id, each under its name; one with none adds nothing', async () => {
    const { read } = setup({ beta: 'Use beta.', gamma: '', alpha: 'Use alpha.', closed: 'No.' });
    expect(await read()).toBe('# alpha\n\nUse alpha.\n\n# beta\n\nUse beta.');
    expect(await setup({ gamma: '' }).read()).toBeUndefined();
  });

  it('has only the sources that are on for the caller', async () => {
    const view = new Map([
      ['alpha', { on: false, hiddenTools: [] }],
      ['beta', { on: true, hiddenTools: [] }],
    ]);
    const { read } = setup({ alpha: 'Use alpha.', beta: 'Use beta.' }, view);
    expect(await read()).toBe('# beta\n\nUse beta.');
  });

  it('is read once for each caller, and a failed read is logged and not kept', async () => {
    const texts: Texts = { alpha: 'Use alpha.', beta: undefined };
    const { read, instructionsOf, lines } = setup(texts);
    expect(await read()).toBe('# alpha\n\nUse alpha.');
    expect(lines.join('')).toContain('"reason":"timeout"');
    texts['beta'] = 'Use beta.';
    expect(await read()).toContain('Use beta.');
    expect(instructionsOf.mock.calls.map(([{ id }]) => id)).toEqual(['alpha', 'beta', 'beta']);
    await read('other');
    expect(instructionsOf).toHaveBeenCalledTimes(5);
  });

  it('leaves out a whole source over the total limit', async () => {
    const { instructionsChars } = GATEWAY_LIMITS;
    const half = 'x'.repeat(instructionsChars / 2);
    const { read, lines } = setup({ a: half, b: half, c: 'Use c.', d: 'x'.repeat(100_000) });
    const text = await read();
    expect(text).toBe(`# a\n\n${half}\n\n# c\n\nUse c.`);
    expect(text?.length).toBeLessThanOrEqual(instructionsChars);
    expect(lines.filter((line) => line.includes('"reason":"too_long"'))).toHaveLength(2);
  });
});
