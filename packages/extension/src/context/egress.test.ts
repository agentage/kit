import { describe, expect, it } from 'vitest';
import { validateManifest } from '../manifest/read-manifest.js';
import { SHA } from '../test-support/packages.js';
import { createContext } from './context.js';
import { proxyFromEnv } from './egress.js';
import { createTestContext } from './test-context.js';

const PROXY = 'http://user:pass@proxy.internal:3128';
const ownManifest = {
  name: '@agentage/extension-probe',
  version: '0.1.0',
  engines: { agentage: '^0.30' },
  agentage: { id: 'probe', parts: { api: true, worker: { own: true } } },
};
const plainManifest = {
  ...ownManifest,
  agentage: { id: 'probe', parts: { api: true, worker: true } },
};
const base = (manifest: object, part: 'worker' | 'api') => ({
  pkg: validateManifest(manifest),
  part,
  origin: 'http://127.0.0.1',
  commit: SHA,
});

describe('ctx.egress', () => {
  it('gives the proxy for a child env on an own worker', () => {
    const ctx = createContext({ ...base(ownManifest, 'worker'), egressProxy: PROXY });
    expect(ctx.egress.env()).toEqual({ HTTPS_PROXY: PROXY, https_proxy: PROXY });
  });

  it('gives {} with no proxy', () => {
    const ctx = createContext({ ...base(ownManifest, 'worker'), egressProxy: '' });
    expect(ctx.egress.env()).toEqual({});
    const blank = createContext({ ...base(ownManifest, 'worker'), egressProxy: '   ' });
    expect(blank.egress.env()).toEqual({});
  });

  it('gives {} on a worker that is not own and on another part', () => {
    const plain = createContext({ ...base(plainManifest, 'worker'), egressProxy: PROXY });
    const api = createContext({ ...base(ownManifest, 'api'), egressProxy: PROXY });
    expect(plain.egress.env()).toEqual({});
    expect(api.egress.env()).toEqual({});
  });

  it('returns a fresh object each call', () => {
    const ctx = createContext({ ...base(ownManifest, 'worker'), egressProxy: PROXY });
    ctx.egress.env()['HTTPS_PROXY'] = 'x';
    expect(ctx.egress.env()['HTTPS_PROXY']).toBe(PROXY);
  });

  it('reads HTTPS_PROXY, then https_proxy, once at build', () => {
    expect(proxyFromEnv({ HTTPS_PROXY: 'a', https_proxy: 'b' })).toBe('a');
    expect(proxyFromEnv({ https_proxy: 'b' })).toBe('b');
    expect(proxyFromEnv({ HTTPS_PROXY: '', https_proxy: 'b' })).toBe('b');
    expect(proxyFromEnv({})).toBeUndefined();
    const prior = process.env['HTTPS_PROXY'];
    process.env['HTTPS_PROXY'] = 'http://p:1';
    const ctx = createContext(base(ownManifest, 'worker'));
    process.env['HTTPS_PROXY'] = 'http://changed:2';
    if (prior === undefined) delete process.env['HTTPS_PROXY'];
    else process.env['HTTPS_PROXY'] = prior;
    expect(ctx.egress.env()['HTTPS_PROXY']).toBe('http://p:1');
  });

  it('follows the own worker rule in createTestContext', async () => {
    const fake = 'http://fake:1';
    const env = { HTTPS_PROXY: fake, https_proxy: fake };
    const open = { egressProxy: fake, store: false, manifest: ownManifest };
    const own = createTestContext({ ...open, extension: { id: 'probe', part: 'worker' } });
    const api = createTestContext({ ...open, extension: { id: 'probe', part: 'api' } });
    const plain = createTestContext({
      ...open,
      manifest: plainManifest,
      extension: { id: 'probe', part: 'worker' },
    });
    const none = createTestContext({
      egressProxy: fake,
      store: false,
      extension: { part: 'worker' },
    });
    expect(own.egress.env()).toEqual(env);
    expect(api.egress.env()).toEqual({});
    expect(plain.egress.env()).toEqual({});
    expect(none.egress.env()).toEqual({});
    await Promise.all([own.close(), api.close(), plain.close(), none.close()]);
  });
});
