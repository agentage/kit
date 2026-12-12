import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { recordedLog, serveApp, type Served } from '../test-support/http.js';
import { API_MANIFEST, SHA, tempPackage } from '../test-support/packages.js';
import { NOT_FOUND_PAGE } from './not-found.js';
import { createPagesApp } from './pages-app.js';
import { type PagesSite } from './pages.js';
import { siteFromDir } from './site-from-dir.js';

const BUILD = { commit: SHA, buildTime: '2026-11-05T10:00:00Z' };
const PKG = { ...API_MANIFEST, agentage: { id: 'site', parts: { pages: true } } };

let served: Served | undefined;
afterEach(async () => served?.close());

const serve = async (site: PagesSite) => {
  served = await serveApp(createPagesApp({ pkg: PKG, build: BUILD, log: recordedLog().log, site }));
  return (path: string, init?: RequestInit) => fetch(`${served!.url}${path}`, init);
};

const rawGet = (url: string) =>
  new Promise<{ status: number; csp: string | undefined }>((resolve, reject) => {
    const { hostname, port } = new URL(url);
    const path = url.slice(url.indexOf('/', 'http://'.length));
    request({ hostname, port, path }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, csp: String(res.headers['content-security-policy']) });
    })
      .on('error', reject)
      .end();
  });

describe('the 404 page of a pages part', () => {
  it('an unknown path: 404, the kit page, HTML, no-store, noindex, a link to the start page', async () => {
    const go = await serve({ '/': '<p>home</p>' });
    const res = await go('/trol;kl;kasd');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const body = await res.text();
    expect(body).toBe(NOT_FOUND_PAGE);
    expect(body).toContain('<meta name="robots" content="noindex">');
    expect(body).toContain('<a href="/">Go to the start page</a>');
    expect(body).toContain('prefers-color-scheme:dark');
    expect(body).not.toContain('<script');
  });

  it('never echoes the path: a path with a script tag and quotes', async () => {
    const go = await serve({ '/': '<p>home</p>' });
    const res = await go(`/%3Cscript%3Ealert(1)%3C/script%3E%22'x`);
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toBe(NOT_FOUND_PAGE);
    expect(body).not.toMatch(/alert|%3C|"'x/);
  });

  it.each([
    ['404.html', { '404.html': '<h1>own 404</h1>' }],
    ['404/index.html', { '404/index.html': '<h1>own 404</h1>' }],
  ])('a static export with %s: its own page for every unknown path', async (_f, files) => {
    const dir = await tempPackage({ 'index.html': '<p>home</p>', ...files });
    const go = await serve(siteFromDir(dir, { origin: 'https://example.test' }));
    for (const path of ['/nope', '/404', '/404.html']) {
      const res = await go(path);
      expect([path, res.status, await res.text()]).toEqual([path, 404, '<h1>own 404</h1>']);
    }
    expect((await go('/')).status).toBe(200);
  });

  it('/404 and /404.html answer 404 with the kit page when the site has none', async () => {
    const go = await serve({ '/': '<p>home</p>' });
    for (const path of ['/404', '/404.html']) expect((await go(path)).status).toBe(404);
  });

  it('HEAD of an unknown path: 404 and the headers of GET, no body', async () => {
    const go = await serve({ '/': '<p>home</p>' });
    const get = await go('/nope');
    const head = await go('/nope', { method: 'HEAD' });
    expect([head.status, await head.text()]).toEqual([404, '']);
    expect(head.headers.get('content-type')).toBe(get.headers.get('content-type'));
  });

  it.each([
    ['a static export (404.html)', true],
    ['a site map with /404', false],
  ])(
    '%s with an inline script: the CSP allows it at an unknown path and at /404',
    async (_w, fromDir) => {
      const page = '<h1>own 404</h1><script>document.title="x"</script>';
      const site = fromDir
        ? siteFromDir(await tempPackage({ 'index.html': '<p>home</p>', '404.html': page }), {
            origin: 'https://example.test',
          })
        : { '/': '<p>home</p>', '/404': page };
      const go = await serve(site);
      const csp = async (path: string) => (await go(path)).headers.get('content-security-policy');
      expect(await csp('/nope')).toMatch(/script-src[^;]*'sha256-/);
      expect(await csp('/404')).toBe(await csp('/nope'));
      expect(await csp('/')).not.toMatch(/'sha256-/);
    }
  );

  it('a redirect at /404 and the page with a script at /404.html: one entry for body and policy', async () => {
    const page = '<h1>own 404</h1><script>document.title="x"</script>';
    const go = await serve({
      '/': '<p>home</p>',
      '/known': '<p>known</p>',
      '/404': { redirect: 'https://example.test/' },
      '/404.html': page,
    });
    const res = await go('/nope');
    expect([res.status, await res.text()]).toEqual([404, page]);
    expect(res.headers.get('content-security-policy')).toMatch(/script-src[^;]*'sha256-/);
    // A raw target with a dot segment (fetch would resolve it): the 404 under the 404 page's policy.
    const dots = await rawGet(`${served!.url}/x/../known`);
    expect(dots.status).toBe(404);
    expect(dots.csp).toBe(res.headers.get('content-security-policy'));
  });
});
