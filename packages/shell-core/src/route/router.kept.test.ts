// D5: the first segments the shell keeps are the kit's list; a drift fails here.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KEPT_FIRST_SEGMENTS } from './router.js';

describe('KEPT_FIRST_SEGMENTS', () => {
  it('is the ROOT_ROUTE_OWN list of the kit', async () => {
    const file = fileURLToPath(
      new URL('../../../extension/src/api/root-routes.ts', import.meta.url)
    );
    const src = await readFile(file, 'utf8');
    const list = src.slice(src.indexOf('ROOT_ROUTE_OWN = ['), src.indexOf('] as const;'));
    const names = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
    expect(names.length).toBeGreaterThan(0);
    expect([...KEPT_FIRST_SEGMENTS].sort()).toEqual([...new Set(names)].sort());
  });
});
