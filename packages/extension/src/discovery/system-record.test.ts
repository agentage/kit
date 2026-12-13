import { describe, expect, it } from 'vitest';
import { PackageSchema } from '../manifest/manifest.schema.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { isSystemExtension, systemGrantOf } from '../shared/declared.js';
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

  it('isSystemExtension is true for system: true, false for false and no key', () => {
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

describe('agentage.system as a worker grant', () => {
  const WORKER = { parts: { ...SPEC_MANIFEST.agentage.parts, worker: true } };
  const grant = (system: unknown, extra: object = WORKER) => withAgentage({ ...extra, system });
  const id = SPEC_MANIFEST.agentage.id;
  const refusal = (system: unknown, extra?: object) => {
    const result = PackageSchema.safeParse(grant(system, extra));
    return result.success ? '' : result.error.issues.map((i) => i.message).join(' | ');
  };

  it('accepts scopes of the own id and defaults parts to worker', () => {
    const system = { scopes: [`${id}:read`, `${id}:write`] };
    const pkg = manifest({ ...WORKER, system });
    expect(pkg.agentage.system).toEqual({ ...system, parts: ['worker'] });
    expect(isSystemExtension(pkg.agentage)).toBe(true);
    expect(systemGrantOf(pkg.agentage)?.parts).toEqual(['worker']);
  });

  it('refuses admin, a bad shape, another id, no scope and a duplicate', () => {
    expect(refusal({ scopes: [`${id}:admin`] })).toContain('admin scope is never granted');
    expect(refusal({ scopes: ['read'] })).toContain('<extension id>:read');
    expect(refusal({ scopes: [`${id}:delete`] })).toContain('read or write');
    expect(refusal({ scopes: ['memory:read'] })).toContain(`own extension (${id})`);
    expect(refusal({ scopes: [] })).toContain('at least one scope');
    expect(refusal({ scopes: [`${id}:read`, `${id}:read`] })).toContain('must be unique');
    expect(refusal({})).not.toBe('');
    expect(refusal({ scopes: [`${id}:read`], extra: 1 })).not.toBe('');
  });

  it('refuses api, mcp, a part the manifest lacks and an unknown part', () => {
    const scopes = [`${id}:read`];
    const api = { parts: { ...WORKER.parts, api: true, mcp: true } };
    expect(refusal({ scopes, parts: ['api'] }, api)).toContain('api and mcp answer a user');
    expect(refusal({ scopes, parts: ['mcp'] }, api)).toContain('api and mcp answer a user');
    expect(refusal({ scopes, parts: ['worker', 'worker'] })).toContain('parts must be unique');
    expect(refusal({ scopes, parts: ['cli'] })).toContain('only the worker part');
    expect(refusal({ scopes, parts: ['nope'] })).not.toBe('');
    expect(refusal({ scopes, parts: [] })).not.toBe('');
    expect(refusal({ scopes }, { parts: { api: true } })).toContain(
      'the manifest has no such part'
    );
  });

  it('the record carries the object form and discovery leaves it out', () => {
    const system = { scopes: [`${id}:write`], parts: ['worker'] };
    const pkg = manifest({ ...WORKER, system });
    const record = validateRecord(JSON.parse(JSON.stringify(recordOf(pkg, BUILD, IMAGE))));
    expect(record.system).toEqual(system);
    const doc = discoveryDocument(
      hostedRecordOf(pkg, BUILD, ['api'], {}),
      'http://127.0.0.1:4243',
      { serves: ['api'] }
    );
    expect(doc).not.toHaveProperty('system');
  });

  it('a record refuses a grant of a wrong shape', () => {
    const record = recordOf(manifest({}), BUILD, IMAGE);
    expect(() => validateRecord({ ...record, system: { scopes: [] } })).toThrow();
    expect(() => validateRecord({ ...record, system: false })).toThrow();
  });
});
