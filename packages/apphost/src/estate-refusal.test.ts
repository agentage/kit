import { describe, expect, it } from 'vitest';
import { type ExtensionPackage } from '@agentage/extension/internal';
import { API_MANIFEST } from '../../extension/src/test-support/packages.js';
import { assertEstateServes, estateRefusals } from './estate-refusal.js';

const withAgentage = (more: object): ExtensionPackage =>
  ({ ...API_MANIFEST, agentage: { ...API_MANIFEST.agentage, ...more } }) as ExtensionPackage;

describe('the estate refusal (D125.3)', () => {
  it('refuses databases and a non-empty uses by name, allows share and shared.*', () => {
    const local = withAgentage({ databases: { notes: {} }, uses: { settings: ['a.b'] } });
    expect(() => assertEstateServes(local)).toThrow(
      expect.objectContaining({
        code: 'LOCAL_ONLY',
        message: expect.stringContaining('databases and uses'),
      })
    );
    const shared = withAgentage({
      uses: { settings: [] },
      settings: { 'shared.x': { type: 'string', default: '' } },
    });
    expect(() => assertEstateServes(shared)).not.toThrow();
    const dbOnly = withAgentage({ databases: { notes: {} } });
    const env = { AGENTAGE_DATA_URL: 'http://data-x_data:8080' };
    expect(() => assertEstateServes(dbOnly, env)).not.toThrow();
    expect(estateRefusals([dbOnly], env)).toEqual([]);
    expect(estateRefusals([shared, local])).toEqual([
      expect.stringMatching(
        /^installation\.json extensions probe: probe declares databases and uses/
      ),
    ]);
  });
});
