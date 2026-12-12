import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  docOf,
  startWithShell,
  type Started,
  upstream,
} from './test-support/cloud-start.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const PAGE = '<!doctype html><title>shell</title>';
const NAV = [
  { title: 'Overview', path: '' },
  { title: 'Guides', items: [{ title: 'Start', path: 'guide/start' }] },
];
const PAGES = ['/theming', '/components/theming', '/components/*'];

// The primary row notes (api and app public) with the given app meta, and a second row `other`.
const start = async (app: { nav?: unknown[]; pages?: string[] }) => {
  const notes = await upstream(docOf('notes', ['api', 'app'], app));
  const other = await upstream(docOf('other', ['api', 'app'], { pages: ['/only'] }));
  host = await startWithShell({
    extensions: [
      { id: 'notes', expose: { api: 'public', app: 'public' } },
      { id: 'other', expose: { api: 'public', app: 'public' } },
    ],
    upstreams: [
      { id: 'notes', address: notes.address },
      { id: 'other', address: other.address },
    ],
    primary: 'notes',
  });
  return { call: host.call, notes };
};

const ACCEPTS: [string, Record<string, string>][] = [
  ['text/html', { accept: 'text/html' }],
  ['*/*', { accept: '*/*' }],
  ['no Accept', {}],
];
const KNOWN = [
  '/',
  '/guide/start',
  '/guide/start/',
  '/theming',
  '/theming/?x=1#top',
  '/components/theming',
  '/components/forms',
  '/components/forms/a/b',
  '/notes',
  '/notes/guide/start',
  '/other/only',
];
const UNKNOWN = [
  '/nope',
  '/guide',
  '/guide/start/x',
  '/theming/x',
  '/components',
  '/nope?theming',
  '/notes/nope',
  '/other/theming',
  '/%3Cscript%3Ealert(1)%3C%2Fscript%3E',
];

describe('a row with agentage.app.pages answers an unknown path with status 404 and the same page', () => {
  it.each(ACCEPTS)(
    '%s: known paths are 200, other paths 404, the body is the one page',
    async (_n, headers) => {
      const { call } = await start({ nav: NAV, pages: PAGES });
      for (const path of KNOWN) {
        const res = await call(path, { headers });
        expect([path, res.status, res.body]).toEqual([path, 200, PAGE]);
      }
      for (const path of UNKNOWN) {
        const res = await call(path, { headers });
        expect([path, res.status, res.body]).toEqual([path, 404, PAGE]);
        expect(res.headers['content-type']).toContain('text/html');
      }
    }
  );

  it('HEAD answers the status and headers of GET with no body', async () => {
    const { call } = await start({ nav: NAV, pages: PAGES });
    for (const path of ['/nope', '/theming']) {
      const get = await call(path, { headers: { accept: '*/*' } });
      const head = await call(path, { method: 'HEAD', headers: { accept: '*/*' } });
      expect([head.status, head.body]).toEqual([get.status, '']);
      for (const h of ['content-type', 'content-length', 'cache-control'])
        expect(head.headers[h], h).toBe(get.headers[h]);
    }
  });

  it('never puts the path into the body', async () => {
    const { call } = await start({ pages: [] });
    const res = await call('/%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E', {
      headers: { accept: 'text/html' },
    });
    expect([res.status, res.body]).toEqual([404, PAGE]);
  });

  it('a double leading slash is refused by the host before the page rule (400), never a 200 page', async () => {
    const { call } = await start({ pages: [] });
    const res = await call('//nope', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(400);
  });

  it('an empty list is valid: only the root and the nav paths are pages', async () => {
    const { call } = await start({ nav: NAV, pages: [] });
    expect((await call('/guide/start', { headers: { accept: 'text/html' } })).status).toBe(200);
    expect((await call('/theming', { headers: { accept: 'text/html' } })).status).toBe(404);
  });

  it('a row with no pages key keeps every path as a page', async () => {
    const { call } = await start({ nav: NAV });
    for (const path of ['/nope', '/a/b/c', '/notes/nope'])
      expect((await call(path, { headers: { accept: 'text/html' } })).status, path).toBe(200);
  });

  it('JSON asked is still the JSON 404', async () => {
    const { call } = await start({ nav: NAV, pages: PAGES });
    const json = await call('/theming', { headers: { accept: 'application/json' } });
    expect([json.status, json.headers['content-type']]).toEqual([
      404,
      expect.stringContaining('json'),
    ]);
  });

  it('the api part, the files of the app and the host routes keep their answers', async () => {
    const { call, notes } = await start({ nav: NAV, pages: [] });
    for (const path of [
      '/llms.txt',
      '/robots.txt',
      '/sitemap.xml',
      '/guide/start.md',
      '/favicon.ico',
    ])
      expect([path, (await call(path)).status]).toEqual([path, 200]);
    expect((await call('/api/notes/llms.txt')).status).toBe(200);
    expect(notes.seen.map((s) => s.url)).toEqual([
      '/llms.txt',
      '/robots.txt',
      '/sitemap.xml',
      '/guide/start.md',
      '/favicon.ico',
      '/api/notes/llms.txt',
    ]);
    expect((await call('/health')).status).toBe(200);
    expect((await call('/shell/session')).status).toBe(200);
    expect((await call('/.well-known/agentage-host.json')).status).toBe(200);
    expect((await call('/shell/missing.js')).status).toBe(404);
    const missing = await call('/shell/missing.js', { headers: { accept: 'text/html' } });
    expect(missing.body).not.toBe(PAGE);
  });
});
