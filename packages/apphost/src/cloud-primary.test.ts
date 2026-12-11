import { afterEach, describe, expect, it } from 'vitest';
import { fakeAuth } from './test-support/cloud-host.js';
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

const ISSUER = 'https://auth.next.agentage.io';
const HTML = { accept: 'text/html' };

// The host of the brief: a shell, the primary row notes (api and app public) and a second app
// row. notesExpose without api tests the host whose primary has no api part.
const start = async (notesExpose: Record<string, string> = { api: 'public', app: 'public' }) => {
  const serves = notesExpose['api'] === 'public' ? ['api', 'app'] : ['app'];
  const notes = await upstream(docOf('notes', serves));
  const other = await upstream(docOf('other', ['app']));
  const auth = fakeAuth();
  host = await startWithShell(
    {
      extensions: [
        { id: 'notes', expose: notesExpose },
        { id: 'other', expose: { app: 'public' } },
      ],
      upstreams: [
        { id: 'notes', address: notes.address },
        { id: 'other', address: other.address },
      ],
      primary: 'notes',
    },
    { AGENTAGE_ISSUER: ISSUER },
    { fetcher: auth.fetcher }
  );
  return { notes, other, call: host.call };
};

describe('a cloud host with a primary extension (D3)', () => {
  it('the pages of the primary: 200 for an html or any Accept, the JSON 404 for JSON asked', async () => {
    const { call, notes } = await start();
    for (const path of ['/', '/connect', '/notes', '/notes/connect', '/v1.2/page'])
      expect((await call(path, { headers: HTML })).status, path).toBe(200);
    expect((await call('/connect')).status).toBe(200);
    expect((await call('/', { headers: { accept: 'application/json' } })).status).toBe(404);
    expect(notes.seen).toEqual([]);
  });

  it('the files of the primary go to its api part with the path and query kept', async () => {
    const { call, notes } = await start();
    for (const path of ['/llms.txt', '/connect.md', '/docs/connect.md', '/favicon.ico'])
      expect((await call(path)).status, path).toBe(200);
    expect((await call('/llms.txt?x=1')).status).toBe(200);
    expect(notes.seen.map((s) => s.url)).toEqual([
      '/llms.txt',
      '/connect.md',
      '/docs/connect.md',
      '/favicon.ico',
      '/llms.txt?x=1',
    ]);
    const head = await call('/llms.txt', { method: 'HEAD' });
    expect([head.status, head.body]).toEqual([200, '']);
  });

  it('a path under the id of another row answers as before, never at the api of the primary', async () => {
    const { call, notes, other } = await start();
    expect((await call('/other/x.md')).status).toBe(404);
    expect((await call('/other/x.md', { headers: HTML })).status).toBe(200);
    expect((await call('/api/other/x.md')).status).toBe(404);
    expect((await call('/other/page', { headers: HTML })).status).toBe(200);
    expect(notes.seen).toEqual([]);
    expect(other.seen).toEqual([]);
  });

  it('the routes that exist today are unchanged', async () => {
    const { call, notes } = await start();
    expect((await call('/api/notes/llms.txt')).status).toBe(200);
    expect(notes.seen.map((s) => s.url)).toEqual(['/api/notes/llms.txt']);
    expect((await call('/health')).status).toBe(200);
    expect((await call('/shell/session')).status).toBe(200);
    expect((await call('/shell/missing.js')).status).toBe(404);
    expect((await call('/.well-known/foo.txt')).status).toBe(404);
    const doc = JSON.parse((await call('/.well-known/agentage-host.json')).body) as {
      primary?: string;
    };
    expect(doc.primary).toBe('notes');
  });

  it('a file of a primary with no api part is the 404 envelope, never a page', async () => {
    const { call, notes } = await start({ app: 'public' });
    const json = await call('/llms.txt');
    expect(json.status).toBe(404);
    expect((JSON.parse(json.body) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    expect((await call('/llms.txt', { headers: HTML })).status).toBe(404);
    expect((await call('/connect', { headers: HTML })).status).toBe(200);
    expect(notes.seen).toEqual([]);
  });

  it('a file of a down primary is the 503 of its api part', async () => {
    const auth = fakeAuth();
    host = await startWithShell(
      {
        extensions: [{ id: 'notes', expose: { api: 'public', app: 'public' } }],
        upstreams: [{ id: 'notes', address: 'http://127.0.0.1:1' }],
        primary: 'notes',
      },
      { AGENTAGE_ISSUER: ISSUER },
      { fetcher: auth.fetcher }
    );
    const res = await host.call('/llms.txt');
    expect([res.status, res.headers['retry-after']]).toEqual([503, '5']);
  });
});

describe('a host with no primary answers as before', () => {
  it('the same requests give the statuses of today, and no container sees a root path', async () => {
    const notes = await upstream(docOf('notes', ['api', 'app']));
    const other = await upstream(docOf('other', ['app']));
    const auth = fakeAuth();
    host = await startWithShell(
      {
        extensions: [
          { id: 'notes', expose: { api: 'public', app: 'public' } },
          { id: 'other', expose: { app: 'public' } },
        ],
        upstreams: [
          { id: 'notes', address: notes.address },
          { id: 'other', address: other.address },
        ],
      },
      { AGENTAGE_ISSUER: ISSUER },
      { fetcher: auth.fetcher }
    );
    const call = host.call;
    const cases: [string, Record<string, string> | undefined, number][] = [
      ['/', HTML, 200],
      ['/connect', HTML, 404],
      ['/connect', undefined, 404],
      ['/llms.txt', HTML, 404],
      ['/llms.txt', undefined, 404],
      ['/notes', HTML, 200],
      ['/other/page', HTML, 200],
      ['/other/x.md', undefined, 404],
      ['/api/notes/llms.txt', undefined, 200],
      ['/shell/missing.js', undefined, 404],
      ['/health', undefined, 200],
    ];
    for (const [path, headers, status] of cases)
      expect((await call(path, { headers })).status, path).toBe(status);
    expect(notes.seen.map((s) => s.url)).toEqual(['/api/notes/llms.txt']);
    expect(other.seen).toEqual([]);
  });
});
