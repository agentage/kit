import { describe, expect, it } from 'vitest';
import { validateManifest } from '../manifest/read-manifest.js';
import { recordedLog } from '../test-support/http.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { resolveCore } from './core-placeholder.js';
import { settingsFromEnv } from './settings.js';

const PKG = validateManifest({
  ...API_MANIFEST,
  agentage: {
    id: 'probe',
    parts: { api: true },
    settings: {
      market: { type: 'string', default: '' },
      every: { type: 'integer', default: 1 },
      on: { type: 'boolean', default: false },
    },
  },
});

const CORE = 'https://core.example.io';

const from = (given: Record<string, unknown>, core?: string) =>
  settingsFromEnv(
    PKG,
    {
      AGENTAGE_SETTINGS: JSON.stringify(given),
      ...(core === undefined ? {} : { AGENTAGE_CORE_URL: core }),
    },
    recordedLog().log
  );

const market = (value: unknown, core?: string) => from({ market: value }, core)['market'];

describe('the {core} setting value', () => {
  it('is the core address', () => {
    expect(market('{core}', CORE)).toBe(CORE);
  });

  it('is the core address plus the path, with no double slash', () => {
    expect(market('{core}/api/market', CORE)).toBe(`${CORE}/api/market`);
    expect(market('{core}/api', `${CORE}/`)).toBe(`${CORE}/api`);
  });

  it.each(['https://other.io', 'x{core}', 'a/{core}/b', '{core}x', '{CORE}', '{ core }', ''])(
    'leaves %j unchanged',
    (value) => {
      expect(market(value, CORE)).toBe(value);
      expect(resolveCore('market', value, {})).toBe(value);
    }
  );

  it.each([undefined, ''])('stops the start naming the setting when the address is %j', (core) => {
    expect(() => market('{core}', core)).toThrow(
      'setting market: {core} needs AGENTAGE_CORE_URL, which is not set'
    );
  });

  it('leaves a value that is not a string alone', () => {
    expect(resolveCore('n', 5, {})).toBe(5);
  });

  it('gives a {core} on an integer or boolean setting the does-not-fit error, with its own value only', () => {
    const msg = 'setting every: "{core}" does not fit its declaration';
    expect(() => from({ every: '{core}', market: 'secret-value' }, CORE)).toThrow(msg);
    expect(() => from({ on: '{core}' }, CORE)).toThrow(
      'setting on: "{core}" does not fit its declaration'
    );
    expect(() => from({ every: '{core}', market: 'secret-value' }, CORE)).not.toThrow(
      /secret-value|core\.example/
    );
  });

  it('leaves an undeclared key to the warning path, with no address set', () => {
    expect(() => from({ extra: '{core}' })).not.toThrow();
    expect(from({ extra: '{core}' })['extra']).toBeUndefined();
  });

  it('leaves nested objects and arrays untouched', () => {
    const nested = { a: '{core}', b: ['{core}'] };
    expect(resolveCore('n', nested, {})).toBe(nested);
    expect(resolveCore('n', ['{core}'], {})).toEqual(['{core}']);
  });
});
