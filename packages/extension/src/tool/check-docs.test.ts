import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES } from './check.js';

const ROOT = join(import.meta.dirname, '../../../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const COUNT = /\b(\w+) (?:check |conformance )?rules\b/g;

// Each "N rules", "N check rules" and "N conformance rules" of a page, as a number.
const countsIn = (path: string): number[] =>
  [...read(path).matchAll(COUNT)]
    .map(([, word]) =>
      /^\d+$/.test(word ?? '') ? Number(word) : WORDS.indexOf((word ?? '').toLowerCase())
    )
    .filter((count) => count > 0);

describe('the rules of check in the docs', () => {
  it('docs/tool.md lists the rules of the code, in their order', () => {
    const table = read('docs/tool.md').split('| Rule ')[1]?.split('\n\n')[0] ?? '';
    const names = [...table.matchAll(/^\| `(\w+)` /gm)].map((match) => match[1]);
    expect(names).toEqual(RULES.map((rule) => rule.name));
  });

  it('the sample report of docs/extension-package.md names every rule', () => {
    const sample = /"rules": (\[[^\]]*\])/.exec(read('docs/extension-package.md'))?.[1] ?? '[]';
    expect(JSON.parse(sample)).toEqual(RULES.map((rule) => rule.name));
  });

  it.each(['docs/tool.md', 'docs/build-an-extension.md', 'README.md', 'CLAUDE.md'])(
    '%s says how many rules there are',
    (path) => {
      const counts = countsIn(path);
      expect(counts.length).toBeGreaterThan(0);
      expect(new Set(counts)).toEqual(new Set([RULES.length]));
    }
  );
});
