import { afterEach, describe, expect, it } from 'vitest';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { API_MANIFEST, SHA } from '../test-support/packages.js';
import { createPagesApp } from './pages-app.js';
import { type PagesSite } from './pages.js';

const BUILD = { commit: SHA, buildTime: '2026-11-05T10:00:00Z' };
const PKG = { ...API_MANIFEST, agentage: { id: 'site', parts: { pages: true } } };
const LONG = 'public, max-age=31536000, immutable';

const SITE: PagesSite = {
  '/': '<p>home</p>',
  '/robots.txt': 'User-agent: *',
  '/_next/image.js': 'export {};',
  '/_next/static/chunks/main-0a1b2c3d.js': 'export {};',
  '/_next/static/media/font-0a1b2c3d.woff2': new Uint8Array([1, 2]),
  '/_next/static/docs/*': '<p>any</p>',
  '/_next/static/old.js': { redirect: 'https://example.com/new.js' },
};

let served: Served | undefined;
afterEach(async () => served?.close());

const cacheOf = async (path: string) => {
  served = await serveApp(
    createPagesApp({ pkg: PKG, build: BUILD, log: recordedLog().log, site: SITE })
  );
  const res = await fetch(`${served.url}${path}`, { redirect: 'manual' });
  return [res.status, res.headers.get('cache-control')];
};

describe('the cache of a pages part', () => {
  it.each(['/_next/static/chunks/main-0a1b2c3d.js', '/_next/static/media/font-0a1b2c3d.woff2'])(
    'a hashed file is kept for a year: %s',
    async (path) => expect(await cacheOf(path)).toEqual([200, LONG])
  );

  it.each([
    '/',
    '/robots.txt',
    '/_next/image.js',
    '/_next/static/docs/a.js',
    '/_next/static/docs/',
  ])('any other path is asked again: %s', async (path) =>
    expect(await cacheOf(path)).toEqual([200, 'no-cache'])
  );

  it('a missing hashed file is a 404 that nobody keeps, and a redirect has no cache time', async () => {
    expect(await cacheOf('/_next/static/chunks/gone.js')).toEqual([404, 'no-store']);
    await served?.close();
    expect(await cacheOf('/_next/static/old.js')).toEqual([308, null]);
  });
});
