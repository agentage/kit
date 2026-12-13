import { describe, expect, it } from 'vitest';
import { recordOf } from '../discovery/discovery.js';
import { ExtensionRecordSchema } from '../discovery/discovery.schema.js';
import { API_MANIFEST, DIGEST, SHA } from '../test-support/packages.js';
import { PackageSchema } from './manifest.schema.js';
import { mountedIn, scopedSecrets, secretNames } from './parts.js';
import { validateManifest } from './read-manifest.js';

const withAgentage = (agentage: Record<string, unknown>) => ({
  ...API_MANIFEST,
  agentage: { ...API_MANIFEST.agentage, parts: { api: true, worker: true }, ...agentage },
});

const issuesOf = (agentage: Record<string, unknown>): string[] => {
  const result = PackageSchema.safeParse(withAgentage(agentage));
  return result.success
    ? []
    : result.error.issues.map((i) => `${i.path.slice(1).join('.')}: ${i.message}`);
};

const IMAGES = {
  api: `ghcr.io/agentage/probe-api@${DIGEST}`,
  worker: `ghcr.io/agentage/probe-worker@${DIGEST}`,
};

const SHARING = {
  settings: {
    'echo.prefix': { type: 'string', default: '>', share: 'read' },
    'shared.userNickName': { type: 'string', default: '' },
  },
  secrets: [
    'plain',
    { name: 'openai-key', share: 'read' },
    { name: 'worker-key', parts: ['worker'] },
    'shared.github-token',
  ],
  databases: { main: {}, notes: { share: 'read' }, inbox: { share: 'write' } },
  uses: {
    settings: ['memory.memory.limit', 'my-ext.tone'],
    secrets: ['memory.openai-key'],
    databases: ['memory.main', 'notes-x.inbox:write'],
  },
};

describe('manifest: share, uses, databases', () => {
  it('accepts share on settings and secrets, shared.* keys, databases and uses', () => {
    expect(issuesOf(SHARING)).toEqual([]);
  });

  it('accepts an object secret with no parts: every part but ui mounts it', () => {
    const pkg = validateManifest(withAgentage(SHARING));
    expect(secretNames(pkg)).toEqual(['plain', 'openai-key', 'worker-key']);
    expect(scopedSecrets(pkg)).toEqual({ 'worker-key': ['worker'] });
    expect(mountedIn(pkg, 'api')).toEqual(['plain', 'openai-key']);
  });

  it('keeps shared secrets out of the record, which stays valid', () => {
    const pkg = validateManifest(withAgentage(SHARING));
    const record = recordOf(pkg, { commit: SHA, buildTime: '2026-12-01T00:00:00Z' }, IMAGES);
    expect(record.secrets).toEqual(['plain', 'openai-key']);
    expect(ExtensionRecordSchema.safeParse(record).error?.issues).toBeUndefined();
  });

  it('takes hostData as table to reason, and refuses a bad table name or a short reason', () => {
    expect(issuesOf({ hostData: { audit_log: 'the audit row names the caller' } })).toEqual([]);
    expect(issuesOf({ hostData: { Audit: 'the audit row names the caller' } })).not.toEqual([]);
    expect(issuesOf({ hostData: { audit: 'too short' } })).not.toEqual([]);
  });

  it('refuses a share the field does not take', () => {
    expect(issuesOf({ settings: { a: { type: 'string', default: '', share: 'write' } } })).toEqual([
      expect.stringMatching(/^settings\.a\.share: /),
    ]);
    expect(issuesOf({ secrets: [{ name: 'a', share: 'write' }] })).not.toEqual([]);
    expect(issuesOf({ databases: { main: { share: 'all' } } })).not.toEqual([]);
    expect(issuesOf({ databases: { main: { path: 'x' } } })).not.toEqual([]);
  });

  it('refuses bad database names and a bare shared key', () => {
    expect(issuesOf({ databases: { Main: {} } })).not.toEqual([]);
    expect(issuesOf({ databases: { 'a.b': {} } })).not.toEqual([]);
    expect(issuesOf({ settings: { shared: { type: 'string', default: '' } } })).toEqual([
      'settings.shared: a shared setting is shared.<key>',
    ]);
    expect(issuesOf({ secrets: ['shared'] })).toEqual([
      'secrets: a shared secret is shared.<name>',
    ]);
    expect(issuesOf({ secrets: ['other.key'] })).not.toEqual([]);
    expect(issuesOf({ secrets: [`a${'b'.repeat(49)}`] })).not.toEqual([]);
    expect(issuesOf({ secrets: [`shared.a${'b'.repeat(47)}`] })).toEqual([]);
    expect(issuesOf({ secrets: [`shared.a${'b'.repeat(48)}`] })).not.toEqual([]);
  });

  it('refuses a use of itself, of shared, of a reserved id, and a duplicate', () => {
    expect(issuesOf({ uses: { settings: ['probe.a'] } })).toEqual([
      'uses.settings.0: names the extension itself: use the bare key',
    ]);
    expect(issuesOf({ uses: { secrets: ['shared.openai-key'] } })).toEqual([
      'uses.secrets.0: a shared key is declared in settings or secrets, not in uses',
    ]);
    expect(issuesOf({ uses: { databases: ['config.main'] } })).toEqual([
      'uses.databases.0: config is not an extension id',
    ]);
    expect(issuesOf({ uses: { databases: ['notes.main', 'notes.main:write'] } })).toEqual([
      'uses.databases.1: notes.main is listed twice',
    ]);
  });

  it('refuses a malformed or unknown uses entry', () => {
    expect(issuesOf({ uses: { settings: ['bare'] } })).not.toEqual([]);
    expect(issuesOf({ uses: { secrets: ['a.B'] } })).not.toEqual([]);
    expect(issuesOf({ uses: { databases: ['a.b:read'] } })).not.toEqual([]);
    expect(issuesOf({ uses: { stores: [] } })).not.toEqual([]);
  });

  it('reserves the ids shared and config', () => {
    for (const id of ['shared', 'config']) expect(issuesOf({ id })).not.toEqual([]);
  });
});
