// Builds dist/: index.html, shell.js, shell.css, vendor/* (one React for shell and apps).
// The daemon serves dist/index.html at / and dist/* at /shell/*: SHELL_URL is that one mapping.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import postcss from 'postcss';
import { withCsp } from './csp.mjs';

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(pkgDir, 'package.json'));
// J.4.5 row 1: the page names this package's version, the one installation.json names.
export const readShellVersion = async () =>
  JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8')).version;

// What the import map serves; apps and the shell keep these external (K4).
export const EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@agentage/extension/app',
];
export const SHELL_URL = '/shell/';
// `/shell/vendor/react.js` -> `vendor/react.js` in dist/; null for any other path.
export const shellFileOf = (path) =>
  path.startsWith(SHELL_URL) ? path.slice(SHELL_URL.length) : null;

const base = {
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
};

const reexport = (spec, names, withDefault) =>
  `import M from '${spec}';\n${withDefault ? 'export default M;\n' : ''}export const { ${names.join(', ')} } = M;\n`;

// One build with splitting, so react-dom and the app kit import the same React chunk.
const buildVendor = async (out, tmp) => {
  await mkdir(tmp, { recursive: true });
  const files = {
    react: reexport('react', Object.keys(require('react')), true),
    'jsx-runtime': reexport('react/jsx-runtime', ['jsx', 'jsxs', 'Fragment']),
    'react-dom': reexport('react-dom', Object.keys(require('react-dom')), true),
    'react-dom-client': reexport('react-dom/client', ['createRoot', 'hydrateRoot', 'version']),
    app: "export * from '@agentage/app';\n",
  };
  for (const [name, code] of Object.entries(files)) await writeFile(join(tmp, `${name}.js`), code);
  await build({
    ...base,
    entryPoints: Object.fromEntries(Object.keys(files).map((n) => [n, join(tmp, `${n}.js`)])),
    nodePaths: [join(pkgDir, 'node_modules'), join(pkgDir, '../../node_modules')],
    splitting: true,
    outdir: join(out, 'vendor'),
    entryNames: '[name]',
    chunkNames: 'chunk-[hash]',
  });
};

const LIB_IMPORT = /'@agentage\/components\/([a-z-]+)'/g;
const RELATIVE = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+\.js)["']/g;

// The components subpaths the shell and the app kit import (the kit's Split is in the vendor bundle).
const libUsed = async () => {
  const names = new Set();
  for (const dir of [
    join(pkgDir, 'src'),
    join(pkgDir, '../shell-core/src'),
    join(pkgDir, '../app/src'),
  ])
    for (const file of await readdir(dir, { recursive: true }))
      if (/\.tsx?$/.test(file) && !/\.test\./.test(file))
        for (const [, name] of (await readFile(join(dir, file), 'utf8')).matchAll(LIB_IMPORT))
          names.add(name);
  return [...names];
};

// Each used module and every library file it imports: a class in any of them must be generated.
const libSources = async () => {
  const base = pathToFileURL(pkgDir + '/').href;
  const queue = (await libUsed()).map((n) =>
    fileURLToPath(import.meta.resolve(`@agentage/components/${n}`, base))
  );
  const seen = new Set();
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, rel] of (await readFile(file, 'utf8')).matchAll(RELATIVE))
      queue.push(join(dirname(file), rel));
  }
  return [...seen].map((file) => `@source "${file}";`).join('\n');
};

export const buildCss = async (out) => {
  const from = join(pkgDir, 'src/styles/shell.css');
  // The shell core source is outside the package folder: Tailwind scans it as it scans src/.
  const core = `@source "${join(pkgDir, '../shell-core/src')}";`;
  const source = `${await readFile(from, 'utf8')}\n${core}\n${await libSources()}\n`;
  const res = await postcss([tailwind({ base: pkgDir, optimize: { minify: true } })]).process(
    source,
    { from }
  );
  await writeFile(join(out, 'shell.css'), res.css);
};

// The shell source imports the private workspace @agentage/app: the import map names it as apps do.
export const appAsKit = {
  name: 'app-as-kit',
  setup: (b) =>
    b.onResolve({ filter: /^@agentage\/app$/ }, () => ({
      path: '@agentage/extension/app',
      external: true,
    })),
};

export const buildShell = async ({
  out,
  entry = 'src/main.tsx',
  name = 'shell.js',
  html = 'index.html',
}) => {
  await build({
    ...base,
    entryPoints: [join(pkgDir, entry)],
    outfile: join(out, name),
    external: EXTERNALS,
    plugins: [appAsKit],
  });
  const { SPLIT_PREPAINT } = await import('@agentage/app');
  const page = (await readFile(join(pkgDir, 'src/index.html'), 'utf8'))
    .replace('%VERSION%', await readShellVersion())
    .replace('%SPLIT_PREPAINT%', SPLIT_PREPAINT)
    .replace('%ENTRY%', name);
  await writeFile(join(out, html), withCsp(page));
};

export const buildAll = async (out = join(pkgDir, 'dist')) => {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await buildVendor(out, join(pkgDir, '.vendor'));
  await buildShell({ out });
  await buildCss(out);
  return out;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await buildAll();
  console.log(`shell-dashboard  ${out}`);
}
