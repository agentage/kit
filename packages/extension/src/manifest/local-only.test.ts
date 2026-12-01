import { describe, expect, it } from 'vitest';
import { API_MANIFEST } from '../test-support/packages.js';
import { LOCAL_ONLY, LocalOnlyError, localOnlyRefusal } from './local-only.js';
import { validateManifest } from './read-manifest.js';

const pkg = (agentage: Record<string, unknown>) =>
  validateManifest({ ...API_MANIFEST, agentage: { ...API_MANIFEST.agentage, ...agentage } });

describe('estate refusal', () => {
  it('names the local-only fields', () => {
    expect(LOCAL_ONLY).toEqual(['databases', 'uses']);
  });

  it('refuses databases and a non-empty uses, named', () => {
    const refusal = localOnlyRefusal(
      pkg({ databases: { main: {} }, uses: { settings: ['memory.limit'] } })
    );
    expect(refusal).toBeInstanceOf(LocalOnlyError);
    expect(refusal).toMatchObject({ name: 'LocalOnlyError', fields: ['databases', 'uses'] });
    expect(refusal?.message).toBe(
      'probe declares databases and uses: a local host runs it, the estate does not yet'
    );
    expect(localOnlyRefusal(pkg({ uses: { databases: ['notes.main'] } }))?.fields).toEqual([
      'uses',
    ]);
  });

  it('allows share, shared keys, an empty uses and no databases', () => {
    const sharing = pkg({
      settings: {
        'shared.nick': { type: 'string', default: '' },
        a: { type: 'string', default: '', share: 'read' },
      },
      secrets: [{ name: 'key', share: 'read' }, 'shared.token'],
      databases: {},
      uses: { settings: [], secrets: [] },
    });
    expect(localOnlyRefusal(sharing)).toBeUndefined();
    expect(localOnlyRefusal(API_MANIFEST)).toBeUndefined();
  });
});
