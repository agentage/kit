import { describe, expect, it } from 'vitest';
import { ROOT } from './docs-tables.mjs';
import { envNames, envTable } from './env-names.mjs';

const names = new Map([['AGENTAGE_A', new Set(['extension', 'data'])]]);

describe('the AGENTAGE_* names', () => {
  it('come from the sources of the packages, without the tests', () => {
    const found = envNames(ROOT);
    expect([...found.get('AGENTAGE_DB_OPEN')]).toEqual(['extension']);
    expect([...found.get('AGENTAGE_URL')]).toEqual(['apphost']);
  });

  it('a row has the packages, who sets the name and its meaning', () => {
    expect(envTable(names, { AGENTAGE_A: { by: 'estate', text: 'A.' } })).toContain(
      '| `AGENTAGE_A` | data, extension | estate | A. |'
    );
  });

  it('a name with no meaning throws, and so does a meaning with no name', () => {
    expect(() => envTable(names, {})).toThrow('no meaning');
    const gone = { AGENTAGE_A: { by: 'x', text: 'A.' }, AGENTAGE_B: { by: 'x', text: 'B.' } };
    expect(() => envTable(names, gone)).toThrow('no source reads: AGENTAGE_B');
  });
});
