import { afterEach, describe, expect, it } from 'vitest';
import { json, tempPackage } from '../../extension/src/test-support/packages.js';
import { CARRIED_SHELLS } from './shell-package.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Rows,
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

// One public app row `notes` (the primary when asked) and a row with no app, `inner`.
const start = async (shell: string, primary: boolean) => {
  const notes = await upstream(docOf('notes', ['api', 'app']));
  const inner = await upstream(docOf('inner', ['api']));
  const shellDir = await tempPackage({
    'package.json': json({ name: shell, version: '9.1.0' }),
    'dist/index.html': PAGE,
  });
  const rows: Rows = {
    extensions: [
      { id: 'notes', expose: { api: 'public', app: 'public' } },
      { id: 'inner', expose: { api: 'public' } },
    ],
    upstreams: [
      { id: 'notes', address: notes.address },
      { id: 'inner', address: inner.address },
    ],
    shell: { package: shell },
    ...(primary ? { primary: 'notes' } : {}),
  };
  host = await startCloud(await cloudEnv(rows), { shellDir });
  return host.call;
};

const ACCEPTS: [string, Record<string, string>, number][] = [
  ['text/html', { accept: 'text/html' }, 200],
  ['a browser Accept', { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, 200],
  ['*/*', { accept: '*/*' }, 200],
  ['no Accept', {}, 200],
  ['application/json', { accept: 'application/json' }, 404],
];

describe.each(CARRIED_SHELLS.flatMap((s) => [[s, false] as const, [s, true] as const]))(
  'the page of %s (primary %s) for a tool, a bot and a browser',
  (shell, primary) => {
    const path = primary ? '/connect' : '/notes/connect';

    it.each(ACCEPTS)('%s: GET is %i', async (_why, headers, status) => {
      const call = await start(shell, primary);
      const res = await call(path, { headers });
      expect(res.status).toBe(status);
      if (status === 200)
        expect([res.headers['content-type']?.toLowerCase(), res.body]).toEqual([
          'text/html; charset=utf-8',
          PAGE,
        ]);
      else expect(res.headers['content-type']).toContain('application/json');
    });

    it('HEAD answers the status and headers of GET with no body', async () => {
      const call = await start(shell, primary);
      const get = await call(path, { headers: { accept: '*/*' } });
      const head = await call(path, { method: 'HEAD', headers: { accept: '*/*' } });
      expect([head.status, head.body]).toEqual([200, '']);
      for (const h of ['content-type', 'content-length', 'cache-control'])
        expect(head.headers[h], h).toBe(get.headers[h]);
    });

    it('a loose Accept never makes a page of an api path, a file or an unknown path', async () => {
      const call = await start(shell, primary);
      const loose = (p: string) => call(p, { headers: { accept: '*/*' } });
      const paths = ['/api/nosuch/x', '/notes/x.md', '/inner', ...(primary ? [] : ['/nosuch'])];
      for (const p of paths) expect((await loose(p)).body, p).not.toContain(PAGE);
      expect((await loose('/inner')).status).toBe(404);
    });
  }
);
