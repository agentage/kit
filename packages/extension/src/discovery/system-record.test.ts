import { describe, expect, it } from 'vitest';
import { PackageSchema } from '../manifest/manifest.schema.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { isSystemExtension } from '../shared/declared.js';
import { DIGEST, SHA, SPEC_MANIFEST } from '../test-support/packages.js';
import { discoveryDocument, hostedRecordOf, recordOf, validateRecord } from './discovery.js';

const BUILD = { commit: SHA, buildTime: '2026-12-05T10:00:00Z' };
const IMAGE = { api: `ghcr.io/agentage/probe-api@${DIGEST}` };
const withAgentage = (extra: object) => ({
  ...SPEC_MANIFEST,
  agentage: { ...SPEC_MANIFEST.agentage, ...extra },
});
const manifest = (extra: object) => validateManifest(withAgentage(extra));

describe('agentage.system in the manifest', () => {
  it('accepts true and false, refuses a non-boolean', () => {
    expect(PackageSchema.safeParse(withAgentage({ system: true })).success).toBe(true);
    expect(PackageSchema.safeParse(withAgentage({ system: false })).success).toBe(true);
    expect(PackageSchema.safeParse(withAgentage({ system: 'yes' })).success).toBe(false);
    expect(PackageSchema.safeParse(withAgentage({ system: 1 })).success).toBe(false);
  });

  it('isSystemExtension is true only for system: true', () => {
    expect(isSystemExtension(manifest({ system: true }).agentage)).toBe(true);
    expect(isSystemExtension(manifest({ system: false }).agentage)).toBe(false);
    expect(isSystemExtension(manifest({}).agentage)).toBe(false);
  });
});

describe('the release record carries databases, uses and system', () => {
  const declared = {
    databases: { notes: {}, catalog: { global: true, share: 'read' } },
    uses: { databases: ['memory.notes:write'] },
    system: true,
  };

  it('copies them from the manifest, and the schema keeps them', () => {
    const record = validateRecord(recordOf(manifest(declared), BUILD, IMAGE));
    expect(record).toMatchObject(declared);
  });

  it('leaves them out when the manifest declares none, and system false', () => {
    const record = recordOf(manifest({ system: false }), BUILD, IMAGE);
    expect(record).not.toHaveProperty('databases');
    expect(record).not.toHaveProperty('uses');
    expect(record).not.toHaveProperty('system');
  });

  it('an old record without them still validates', () => {
    const old = recordOf(manifest({}), BUILD, IMAGE);
    expect(validateRecord(JSON.parse(JSON.stringify(old)))).toEqual(old);
  });

  it('discovery does not serve them', () => {
    const record = hostedRecordOf(manifest(declared), BUILD, ['api'], {});
    const doc = discoveryDocument(record, 'http://127.0.0.1:4243', { serves: ['api'] });
    for (const key of ['databases', 'uses', 'system']) expect(doc).not.toHaveProperty(key);
  });
});
