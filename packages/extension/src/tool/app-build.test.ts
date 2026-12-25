import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { requireBuildDeps } from './app-load.js';
import { APP_EXTERNALS, appBuilder, buildApp } from './app-build.js';
import { check, RULES } from './check.js';

const APP = `import { useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useAppHost } from '@agentage/extension/app';
export default function Probe() {
  const [n] = useState(0);
  void [createPortal, createRoot];
  return <h1 className="text-amber-300 p-4">{useAppHost().id} {n} v1</h1>;
}
`;

const PKG = {
  ...API_MANIFEST,
  agentage: { id: 'probe', parts: { api: true, app: true }, app: { title: 'Probe' } },
};

const appPackage = (code = APP) =>
  tempPackage({ 'package.json': json(PKG), 'src/app/index.tsx': code });

const read = (dir: string, name: string) => readFile(join(dir, 'dist/app', name), 'utf8');

describe('the app build (S1.2.2 row 7, K4)', () => {
  it('writes the hashed js and css, index.js and app.json naming them', async () => {
    const dir = await appPackage();
    const files = await buildApp(dir);
    expect(files).toEqual({
      entry: expect.stringMatching(/^app-[0-9a-f]{10}\.js$/),
      css: expect.stringMatching(/^app-[0-9a-f]{10}\.css$/),
    });
    expect(JSON.parse(await read(dir, 'app.json'))).toEqual(files);
    expect(await read(dir, 'index.js')).toBe(`export { default } from './${files.entry}';\n`);
    expect((await readdir(join(dir, 'dist/app'))).sort()).toEqual(
      ['app.json', 'index.js', files.css, files.entry].sort()
    );
  });

  it('keeps the five shared imports bare: React and @agentage/extension/app are not bundled', async () => {
    const dir = await appPackage();
    const code = await read(dir, (await buildApp(dir)).entry);
    for (const spec of APP_EXTERNALS) expect(code).toContain(`"${spec}"`);
    expect(code).not.toContain('react.production');
    expect(code.length).toBeLessThan(2000);
  });

  it('css: utilities of src/app only; no preflight, no theme variables', async () => {
    const dir = await appPackage();
    const css = await read(dir, (await buildApp(dir)).css);
    expect(css).toContain('.text-amber-300');
    expect(css).toContain('.p-4');
    expect(css).not.toMatch(/box-sizing|:root|:host|--color-amber-300:/);
  });

  it('a warm rebuild writes new names; the previous build stays, older ones go', async () => {
    const dir = await appPackage();
    const builder = await appBuilder(dir);
    const names = [];
    for (const v of ['v1', 'v2', 'v3']) {
      await writeFile(join(dir, 'src/app/index.tsx'), APP.replace('v1', v));
      names.push((await builder.rebuild()).entry);
    }
    await builder.dispose();
    expect(new Set(names).size).toBe(3);
    const left = (await readdir(join(dir, 'dist/app'))).filter((n) => n.endsWith('.js'));
    expect(left.sort()).toEqual(['index.js', names[1], names[2]].sort());
  });

  it('refuses a package with no src/app entry; a syntax error rejects', async () => {
    const empty = await tempPackage({ 'package.json': json(PKG) });
    await expect(buildApp(empty)).rejects.toThrow('src/app/index.tsx not found');
    await expect(buildApp(await appPackage('export default (<'))).rejects.toThrow();
  });
});

describe('an app that loads code with import()', () => {
  const LAZY = `import { lazy } from 'react';
const Graph = lazy(() => import('./graph.js'));
export default function Probe() { return <Graph />; }
`;
  const graph = (tag: string) => `import { useState } from 'react';
export default function Graph() { return <p className="pb-7">{useState('${tag}')[0]}</p>; }
`;
  const lazyPackage = () =>
    tempPackage({
      'package.json': json(PKG),
      'src/app/index.tsx': LAZY,
      'src/app/graph.tsx': graph('graph v1'),
    });
  const chunksIn = async (dir: string) =>
    (await readdir(join(dir, 'dist/app'))).filter((n) => n.startsWith('chunk-')).sort();

  it('builds the entry and a chunk that the entry names; the css has the classes of both', async () => {
    const dir = await lazyPackage();
    const { entry, css, chunks = [] } = await buildApp(dir);
    expect(entry).toMatch(/^app-[0-9a-f]{10}\.js$/);
    expect(chunks).toEqual([expect.stringMatching(/^chunk-[0-9A-Z]{8}\.js$/)]);
    expect(JSON.parse(await read(dir, 'app.json'))).toEqual({ entry, css, chunks });
    const [code, chunk] = [await read(dir, entry), await read(dir, chunks[0] ?? '')];
    expect(code).toContain(`import("./${chunks[0]}")`);
    expect(code).not.toContain('graph v1');
    expect(chunk).toContain('graph v1');
    expect(chunk).toMatch(/from"react"/);
    expect(await read(dir, css)).toContain('.pb-7');
  });

  it('a rebuild keeps the chunks of the previous build and removes older ones', async () => {
    const dir = await lazyPackage();
    const builder = await appBuilder(dir);
    const built = [];
    for (const v of ['graph v1', 'graph v2', 'graph v3']) {
      await writeFile(join(dir, 'src/app/graph.tsx'), graph(v));
      built.push((await builder.rebuild()).chunks?.[0]);
    }
    expect(new Set(built).size).toBe(3);
    expect(await chunksIn(dir)).toEqual(built.slice(1).sort());
    await writeFile(join(dir, 'src/app/index.tsx'), APP);
    expect(await builder.rebuild()).not.toHaveProperty('chunks');
    expect(await chunksIn(dir)).toEqual([built[2]]);
    await builder.rebuild();
    expect(await chunksIn(dir)).toEqual([]);
    await builder.dispose();
  });

  it.each([
    ['the entry', 'index.tsx', `${APP}export const again = () => import('./index.js');\n`],
    ['a chunk', 'graph.tsx', `export default () => import('./index.js');\n`],
  ])('refuses an import() of the entry in %s', async (_name, file, code) => {
    const dir = await lazyPackage();
    await writeFile(join(dir, 'src/app', file), code);
    await expect(buildApp(dir)).rejects.toThrow('src/app/index.tsx is loaded with import()');
  });
});

describe('check of the app part', () => {
  const rules = { rules: RULES.filter((r) => ['entries', 'sealing'].includes(r.name)) };

  it('an app not built is a problem; fetch( in src/app is a warning', async () => {
    const dir = await appPackage(`${APP}export const x = () => fetch('/api/fixture/x');\n`);
    await mkdir(join(dir, 'dist'));
    const report = await check(dir, rules);
    expect(report.problems).toContainEqual(expect.objectContaining({ rule: 'entries' }));
    expect(report.problems.map((p) => p.problem).join()).toContain(
      'dist/app/index.js not found: run npm run build first'
    );
    expect(report.warnings).toEqual([
      {
        rule: 'sealing',
        file: 'src/app/index.tsx',
        line: 10,
        problem: 'calls fetch(: an app uses useAppHost().api',
      },
    ]);
  });

  it('src/app imports only its own folder and src/lib', async () => {
    const dir = await appPackage(`import '../api/index.js';\n${APP}`);
    const report = await check(dir, { rules: RULES.filter((r) => r.name === 'sealing') });
    expect(report.problems.map((p) => p.problem)).toEqual([
      'imports ../api/index.js: a part imports only its own folder and src/lib',
    ]);
  });
});

describe('the build tools (S1.2.2 row 7)', () => {
  it('a missing tool stops the build with one error naming every missing one', () => {
    const find = (_dir: string, name: string) => (name === 'esbuild' ? 'x' : undefined);
    expect(() => requireBuildDeps('/d', find)).toThrow(
      'the app build needs postcss, @tailwindcss/postcss, tailwindcss, @agentage/components: npm install --save-dev postcss @tailwindcss/postcss tailwindcss @agentage/components'
    );
    expect(() => requireBuildDeps('/d', () => 'x')).not.toThrow();
  });

  it('an app part without @agentage/components stops with the same clear error', () => {
    const find = (_dir: string, name: string) =>
      name.startsWith('@agentage/components') ? undefined : 'x';
    expect(() => requireBuildDeps('/d', find)).toThrow(
      'the app build needs @agentage/components: npm install --save-dev @agentage/components'
    );
  });
});
