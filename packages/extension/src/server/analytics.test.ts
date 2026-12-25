import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostExtension } from '../host/host-extension.js';
import { PackageSchema, type ExtensionPackage } from '../manifest/manifest.schema.js';
import { createPagesApp } from '../pages/pages-app.js';
import {
  HOSTED_MANIFEST,
  NO_STORE_MANIFEST,
  hostedPackage,
} from '../test-support/hosted-fixture.js';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { SHA } from '../test-support/packages.js';
import { createPartApp } from './app.js';

const BASE = { build: { commit: SHA, buildTime: '2026-11-05T10:00:00Z' }, log: recordedLog().log };
const pkgOf = (parts: object, analytics?: string) =>
  ({
    ...HOSTED_MANIFEST,
    agentage: { id: 'site', parts, ...(analytics && { analytics }) },
  }) as unknown as ExtensionPackage;

const REST =
  "font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none'";
const STYLE = "style-src 'self' https: 'unsafe-inline'";
const API = `default-src 'self';base-uri 'self';${REST};script-src 'self';script-src-attr 'none';${STYLE};upgrade-insecure-requests`;
const PAGES = `default-src 'self';base-uri 'self';${REST};script-src 'self' https://auth.example.com;script-src-attr 'none';${STYLE};connect-src 'self' https://auth.example.com`;
const TAG = 'https://www.googletagmanager.com';
const HITS = `${TAG} https://*.google-analytics.com`;

let served: Served | undefined;
afterEach(async () => {
  await served?.close();
  vi.restoreAllMocks();
});

const cspOf = async (app: Parameters<typeof serveApp>[0]) => {
  served = await serveApp(app);
  return (await fetch(`${served.url}/`)).headers.get('content-security-policy') ?? '';
};
const partOf = (part: 'api' | 'mcp', pkg: ExtensionPackage) =>
  createPartApp({ ...BASE, pkg, part, mount: () => undefined });
const pagesOf = (pkg: ExtensionPackage) =>
  createPagesApp({ ...BASE, pkg, site: { '/': 'x' }, platform: ['https://auth.example.com'] });

describe('the policy with no analytics key is the one before the key', () => {
  it('api', async () => expect(await cspOf(partOf('api', pkgOf({ api: true })))).toBe(API));
  it('pages', async () => expect(await cspOf(pagesOf(pkgOf({ pages: true })))).toBe(PAGES));
});

describe('analytics: ga4', () => {
  it('api: the three directives take the preset, the rest stays', async () => {
    const csp = await cspOf(partOf('api', pkgOf({ api: true }, 'ga4')));
    expect(csp.split(';').sort()).toEqual(
      API.replace("script-src 'self'", `script-src 'self' ${TAG}`)
        .replace('data:;object', `data: ${HITS};object`)
        .concat(`;connect-src 'self' ${HITS} https://*.google.com`)
        .split(';')
        .sort()
    );
  });

  it('pages: the same sources beside the platform', async () => {
    const csp = await cspOf(pagesOf(pkgOf({ pages: true }, 'ga4')));
    expect(csp.split(';').sort()).toEqual(
      PAGES.replace('com;script-src-attr', `com ${TAG};script-src-attr`)
        .concat(` ${HITS} https://*.google.com`)
        .replace('data:;object', `data: ${HITS};object`)
        .split(';')
        .sort()
    );
  });

  it('an mcp part keeps its policy', async () =>
    expect(await cspOf(partOf('mcp', pkgOf({ api: true, mcp: true }, 'ga4')))).toBe(API));

  it('a host process of all parts reads the key from the manifest', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { agentage } = NO_STORE_MANIFEST;
    const dir = await hostedPackage({
      ...NO_STORE_MANIFEST,
      agentage: { ...agentage, analytics: 'ga4' },
    });
    const hosted = await hostExtension(dir, { dataDir: '', secrets: { 'api-token': 't' } });
    try {
      expect(await cspOf(hosted.app)).toContain(`script-src 'self' ${TAG};`);
    } finally {
      await hosted.stop();
    }
  });
});

describe('the manifest key', () => {
  const issuesOf = (parts: object, analytics: unknown) =>
    PackageSchema.safeParse(pkgOf(parts, analytics as string)).error?.issues.map((i) => i.message);

  it('takes ga4 with a pages or an api part', () => {
    expect(issuesOf({ pages: true }, 'ga4')).toBeUndefined();
    expect(issuesOf({ api: true }, 'ga4')).toBeUndefined();
  });

  it('refuses it with neither part, and any value that is no preset', () => {
    expect(issuesOf({ mcp: true }, 'ga4')).toEqual(['analytics needs the pages or api part']);
    expect(issuesOf({ api: true }, 'https://evil.example')).toHaveLength(1);
  });
});
