import { describe, expect, it } from 'vitest';
import {
  discoveryDocument,
  hostedRecordOf,
  recordOf,
  validateRecord,
} from '../discovery/discovery.js';
import { workerAskOf } from '../shared/declared.js';
import { DIGEST, SHA, SPEC_MANIFEST } from '../test-support/packages.js';
import { PackageSchema } from './manifest.schema.js';
import { entryOf, normalizeParts } from './parts.js';
import { validateManifest } from './read-manifest.js';
import { isEgressHost } from './worker-ask.schema.js';

const withWorker = (worker: unknown) => ({
  ...SPEC_MANIFEST,
  agentage: { ...SPEC_MANIFEST.agentage, parts: { ...SPEC_MANIFEST.agentage.parts, worker } },
});
const refusal = (worker: unknown) => {
  const result = PackageSchema.safeParse(withWorker(worker));
  return result.success ? '' : result.error.issues.map((i) => i.message).join(' | ');
};
const ASK = { own: true, work: { sizeMb: 512 }, egress: ['github.com', 'api.example.com'] };

describe('parts.worker asks for its own service', () => {
  it('keeps true, false and { entry } valid', () => {
    for (const worker of [true, false, {}, { entry: './dist/jobs.js' }])
      expect(refusal(worker)).toBe('');
  });

  it('takes own, work and egress, and keeps the entry for the build', () => {
    expect(refusal({ ...ASK, entry: './dist/jobs.js' })).toBe('');
    const pkg = validateManifest(withWorker({ ...ASK, entry: './dist/jobs.js' }));
    expect(normalizeParts(pkg.agentage.parts).code.worker).toEqual({ entry: './dist/jobs.js' });
    expect(entryOf(validateManifest(withWorker(ASK)), 'worker')).toBe('./dist/worker/index.js');
  });

  it('refuses work or egress without own: true', () => {
    expect(refusal({ work: { sizeMb: 512 } })).toMatch(/worker work needs own: true/);
    expect(refusal({ own: false, egress: ['github.com'] })).toMatch(/worker egress needs own/);
  });

  it('bounds the work size and the egress list', () => {
    expect(refusal({ own: true, work: { sizeMb: 63 } })).not.toBe('');
    expect(refusal({ own: true, work: { sizeMb: 8193 } })).not.toBe('');
    expect(refusal({ own: true, work: { sizeMb: 1.5 } })).not.toBe('');
    expect(refusal({ own: true, work: {} })).not.toBe('');
    const many = Array.from({ length: 17 }, (_, i) => `h${i}.example.com`);
    expect(refusal({ own: true, egress: many })).not.toBe('');
    expect(refusal({ own: true, egress: ['a.example.com', 'a.example.com'] })).toMatch(/unique/);
  });

  it('takes a host name only as egress', () => {
    for (const host of ['github.com', 'api.github.com', 'a-b.example.io', 'x1.example.co'])
      expect(isEgressHost(host)).toBe(true);
    const bad = [
      'https://github.com',
      'github.com/path',
      'github.com:443',
      '*.github.com',
      '10.0.0.1',
      '[::1]',
      '::1',
      'localhost',
      'GitHub.com',
      'github.com.',
      '-a.example.com',
      'a..com',
      '',
    ];
    for (const host of bad) expect(isEgressHost(host), host).toBe(false);
    expect(refusal({ own: true, egress: ['github.com:443'] })).toMatch(/a host name only/);
  });
});

describe('workerAskOf', () => {
  it('is undefined unless own is true', () => {
    for (const worker of [true, false, {}, { own: false }])
      expect(workerAskOf(validateManifest(withWorker(worker)).agentage)).toBeUndefined();
  });

  it('gives the normalized ask', () => {
    expect(workerAskOf(validateManifest(withWorker({ own: true })).agentage)).toEqual({
      own: true,
      egress: [],
    });
    expect(workerAskOf(validateManifest(withWorker(ASK)).agentage)).toEqual(ASK);
  });
});

describe('the release record carries the ask', () => {
  const BUILD = { commit: SHA, buildTime: '2026-12-13T10:00:00Z' };
  const IMAGE = { api: `ghcr.io/agentage/probe-api@${DIGEST}` };

  it('as boundary.worker, valid by the record schema; not served', () => {
    const pkg = validateManifest(withWorker(ASK));
    expect(validateRecord(recordOf(pkg, BUILD, IMAGE)).boundary).toEqual({ worker: ASK });
    const served = hostedRecordOf(pkg, BUILD, ['api'], {});
    expect(
      discoveryDocument(served, 'http://127.0.0.1:4243', { serves: ['api'] })
    ).not.toHaveProperty('boundary');
  });

  it('has no boundary key for a worker with no ask', () => {
    expect(recordOf(validateManifest(withWorker(true)), BUILD, IMAGE)).not.toHaveProperty(
      'boundary'
    );
  });
});
