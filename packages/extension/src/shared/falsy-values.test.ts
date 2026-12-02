import { describe, expect, it } from 'vitest';
import { recordingLog } from '../context/recording-log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { sharedSettingsOf } from './child-shared.js';
import { type Agentage } from './declared.js';
import { resolveShared } from './resolve-shared.js';
import { sharedMembers } from './shared-members.js';

const OWN = {
  id: 'sync',
  parts: { api: true },
  settings: {
    prefix: { type: 'string', default: '' },
    flag: { type: 'boolean', default: false },
    count: { type: 'integer', default: 0 },
    'shared.userNickName': { type: 'string', default: '' },
    'shared.on': { type: 'boolean', default: false },
    'shared.n': { type: 'integer', default: 0 },
  },
} as Agentage;

const KEYS = ['shared.userNickName', 'shared.on', 'shared.n'];
const FALSY = { 'shared.userNickName': '', 'shared.on': false, 'shared.n': 0 };

describe('a falsy setting is a value', () => {
  it('reads an empty string, false and 0 from the manifest defaults on the cli resolver', () => {
    const r = resolveShared(OWN, new Map(), {});
    const members = sharedMembers({
      id: 'sync',
      agentage: OWN,
      settings: r.settings,
      secrets: r.secrets,
      values: r.values,
    });
    expect(members.setting('sync.prefix')).toBe('');
    expect(members.setting('sync.flag')).toBe(false);
    expect(members.setting('sync.count')).toBe(0);
    for (const key of KEYS) expect(members.setting(key)).toBe(FALSY[key as keyof typeof FALSY]);
  });

  it('reads the same values when the bucket on disk holds them', () => {
    const buckets = {
      settings: { sync: { prefix: '', flag: false, count: 0 }, shared: { on: false } },
    };
    const r = resolveShared(OWN, new Map(), buckets);
    expect(r.settings).toEqual({ prefix: '', flag: false, count: 0 });
    expect(r.values.settings['shared.on']).toBe(false);
  });

  it('reads them in a child from AGENTAGE_SHARED_SETTINGS', () => {
    const pkg = { ...API_MANIFEST, agentage: OWN } as ExtensionPackage;
    const values = sharedSettingsOf(pkg, FALSY, recordingLog([]));
    expect(values).toEqual(FALSY);
    const members = sharedMembers({
      id: 'sync',
      agentage: OWN,
      settings: {},
      secrets: {},
      values: { settings: values },
    });
    for (const key of KEYS) expect(members.setting(key)).toBe(FALSY[key as keyof typeof FALSY]);
  });

  it('still says NO_VALUE for an absent value, and for an empty secret', () => {
    const members = sharedMembers({
      id: 'sync',
      settings: {},
      secrets: {} as never,
      values: { secrets: { 'shared.t': '' } },
    });
    expect(() => members.setting('shared.x')).toThrow(/NO_VALUE|no value/);
    expect(() => members.secret('shared.t')).toThrow(/no value/);
  });
});
