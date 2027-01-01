import { request, type IncomingHttpHeaders } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { json, tempPackage } from '../../extension/src/test-support/packages.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN_HOST,
  SHELL_KEY,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { SHELL_PACKAGE } from './shell-package.js';
import { createCodedCache } from './static-compress.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const JS = `export const shell = ${JSON.stringify('x'.repeat(4000))};\n`;
const APP_JS = `export const app = ${JSON.stringify('y'.repeat(5000))};\n`;
const APP_TAG = 'W/"1391-abc"';

// echo serves one app file as the kit does (Content-Length, ETag, Range) and a large JSON api answer.
const start = async () => {
  const echo = await upstream(docOf('echo', ['api', 'app']));
  const seen: IncomingHttpHeaders[] = [];
  echo.custom = (req, res) => {
    if (req.url?.startsWith('/api/')) return (void res.end(json({ big: 'z'.repeat(5000) })), true);
    if (req.url?.split('?')[0] !== '/app/echo/app-0123456789.js') return false;
    seen.push(req.headers);
    const plain = { etag: APP_TAG, 'content-type': 'text/javascript; charset=utf-8' };
    if (req.headers['if-none-match'] === APP_TAG)
      return (void res.writeHead(304, plain).end(), true);
    res.writeHead(200, { ...plain, 'content-length': APP_JS.length, 'accept-ranges': 'bytes' });
    // Another body under the same ETag: only a store keyed with the query would show it.
    return (void res.end(req.url.includes('?') ? APP_JS.replace('y', 'w') : APP_JS), true);
  };
  const shellDir = await tempPackage({
    'package.json': json({ name: SHELL_PACKAGE, version: '9.1.0' }),
    'dist/index.html': `<!doctype html><title>shell</title>${' '.repeat(2000)}`,
    'dist/shell.js': JS,
    'dist/vendor/chunk-SQE76S5B.js': JS,
    'dist/small.css': 'a{}',
  });
  const rows = {
    extensions: [{ id: 'echo', expose: { api: 'public', app: 'public' } }],
    upstreams: [{ id: 'echo', address: echo.address }],
    shell: SHELL_KEY,
  };
  host = await startCloud(await cloudEnv(rows), { shellDir });
  return { seen };
};

// The raw bytes: a coded body is no UTF-8 text.
const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const o = { host: '127.0.0.1', port: host!.port, path, method };
    const req = request({ ...o, headers: { host: OWN_HOST, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })
      );
    });
    req.on('error', reject).end();
  });

const BR = { 'accept-encoding': 'gzip, deflate, br' };

describe('coded static text on a cloud host', () => {
  it('a hashed shell file is immutable in both forms; no other file is', async () => {
    await start();
    const cache = async (path: string, headers = {}) =>
      (await get(`/shell/${path}`, headers)).headers['cache-control'];
    const chunk = 'vendor/chunk-SQE76S5B.js';
    for (const headers of [BR, {}]) {
      expect(await cache(chunk, headers)).toBe('public, max-age=31536000, immutable');
      expect(await cache('shell.js', headers)).toBe('public, max-age=0');
    }
  });

  it('a shell file: br first, its own ETag and length, Vary; gzip when br is refused', async () => {
    await start();
    const br = await get('/shell/shell.js', BR);
    expect(br.headers).toMatchObject({ 'content-encoding': 'br', vary: 'Accept-Encoding' });
    expect(br.headers['etag']).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+-br"$/);
    expect(Number(br.headers['content-length'])).toBe(br.body.length);
    expect(brotliDecompressSync(br.body).toString()).toBe(JS);
    const gz = await get('/shell/shell.js', { 'accept-encoding': 'br;q=0, gzip' });
    expect([gz.headers['content-encoding'], gunzipSync(gz.body).toString()]).toEqual(['gzip', JS]);
    const again = await get('/shell/shell.js', { ...BR, 'if-none-match': br.headers['etag']! });
    expect([again.status, again.body.length, again.headers['etag']]).toEqual([
      304,
      0,
      br.headers['etag'],
    ]);
  });

  it('the identity form: no Accept-Encoding, a Range, a small file; HEAD has the coded headers', async () => {
    await start();
    const plain = await get('/shell/shell.js');
    expect([
      plain.headers['content-encoding'],
      plain.headers['vary'],
      plain.body.toString(),
    ]).toEqual([undefined, 'Accept-Encoding', JS]);
    const range = await get('/shell/shell.js', { ...BR, range: 'bytes=0-9' });
    expect([range.status, range.headers['content-encoding']]).toEqual([206, undefined]);
    expect((await get('/shell/small.css', BR)).headers['content-encoding']).toBeUndefined();
    const head = await get('/shell/shell.js', BR, 'HEAD');
    expect([head.headers['content-encoding'], head.body.length]).toEqual(['br', 0]);
  });

  it('the shell page is coded; the session and an api answer never are', async () => {
    await start();
    const page = await get('/', { ...BR, accept: 'text/html' });
    expect([page.status, page.headers['content-encoding'], page.headers['cache-control']]).toEqual([
      200,
      'br',
      'no-cache',
    ]);
    expect((await get('/shell/session', BR)).headers['content-encoding']).toBeUndefined();
    const api = await get('/api/echo/x', BR);
    expect([api.status, api.headers['content-encoding']]).toEqual([200, undefined]);
  });

  it('an app file of an upstream: coded once, the upstream asked for its plain form and ETag', async () => {
    const { seen } = await start();
    const path = '/app/echo/app-0123456789.js';
    const br = await get(path, BR);
    expect(br.headers).toMatchObject({ 'content-encoding': 'br', etag: 'W/"1391-abc-br"' });
    expect(br.headers['accept-ranges']).toBeUndefined();
    expect(brotliDecompressSync(br.body).toString()).toBe(APP_JS);
    expect(seen[0]?.['accept-encoding']).toBe('identity');
    const again = await get(path, { ...BR, 'if-none-match': 'W/"1391-abc-br"' });
    expect([again.status, again.headers['etag'], seen[1]?.['if-none-match']]).toEqual([
      304,
      'W/"1391-abc-br"',
      APP_TAG,
    ]);
    // A query is no new form: the same coded body from the store.
    const query = await get(`${path}?x=1`, BR);
    expect(query.body.equals(br.body)).toBe(true);
    const plain = await get(path);
    expect([
      plain.headers['content-encoding'],
      plain.headers['vary'],
      plain.body.toString(),
    ]).toEqual([undefined, 'Accept-Encoding', APP_JS]);
  });
});

describe('createCodedCache', () => {
  it('codes a body once per key and coding, and drops the least recently used over its limit', async () => {
    const cache = createCodedCache(60);
    let reads = 0;
    const body = () => ((reads += 1), Promise.resolve(Buffer.from('a'.repeat(2000))));
    await cache('one', 'gzip', body);
    await cache('one', 'gzip', body);
    expect(reads).toBe(1);
    await cache('two', 'gzip', body);
    await cache('one', 'gzip', body);
    expect(reads).toBe(3);
  });
});
