import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error the build script is plain ESM with no types
import { buildAll, shellFileOf } from '../../scripts/build.mjs';

const shellFile = shellFileOf as (path: string) => string | null;
let out = '';
beforeAll(async () => {
  out = await (buildAll as (o: string) => Promise<string>)(
    await mkdtemp(join(tmpdir(), 'shell-docs-layout-'))
  );
}, 60_000);
afterAll(() => rm(out, { recursive: true, force: true }));

const page = () => readFileSync(join(out, 'index.html'), 'utf8');

// The host serves dist/index.html at / and dist/* at /shell/*.
describe('the dist layout the host serves', () => {
  it('every /shell/ URL in index.html (scripts, css, import map) is a file in dist/', () => {
    const urls = [...page().matchAll(/["'](\/shell\/[^"']+)["']/g)].map((m) => m[1]!);
    expect(urls).toEqual(
      expect.arrayContaining(['/shell/shell.js', '/shell/shell.css', '/shell/vendor/react.js'])
    );
    for (const url of urls) expect(existsSync(join(out, shellFile(url)!)), url).toBe(true);
  });

  it('only /shell/ paths map to files', () => {
    expect(shellFile('/shell/vendor/app.js')).toBe('vendor/app.js');
    expect(shellFile('/probe/shell.js')).toBeNull();
  });
});

// The page holds a session and imports apps by URL: only its own origin and hashed inline scripts run.
describe('the content security policy of the built page', () => {
  const policy = () =>
    /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page())?.[1] ?? '';

  it('allows the sha256 of each inline script and no unsafe source', () => {
    const inline = [...page().matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    expect(inline.length).toBeGreaterThan(0);
    for (const [, body] of inline) {
      const hash = createHash('sha256').update(body!, 'utf8').digest('base64');
      expect(policy()).toContain(`'sha256-${hash}'`);
    }
    expect(policy()).not.toMatch(/unsafe-(inline|eval)/);
  });
});
