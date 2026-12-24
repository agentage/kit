import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { MEANINGS } from './env-meanings.mjs';
import { envNames, envTable } from './env-names.mjs';
import { keyTable } from './key-table.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const schemaTable = (path) => () => keyTable(JSON.parse(read(path)));

// Each generated block: the page, the name in its markers, and the text.
export const BLOCKS = [
  {
    page: 'docs/manifest.md',
    name: 'manifest-keys',
    text: schemaTable('packages/extension/schemas/extension-package.schema.json'),
  },
  {
    page: 'docs/installation.md',
    name: 'installation-keys',
    text: schemaTable('packages/apphost/schemas/installation.schema.json'),
  },
  {
    page: 'docs/environment.md',
    name: 'env-names',
    text: () => envTable(envNames(ROOT), MEANINGS),
  },
];

export const replaceBlock = (source, name, text) => {
  const start = `<!-- generated ${name}: npm run docs -->`;
  const end = `<!-- end ${name} -->`;
  const [from, to] = [source.indexOf(start), source.indexOf(end)];
  if (from < 0 || to < from) throw new Error(`no block ${name}: ${start} ... ${end}`);
  return `${source.slice(0, from + start.length)}\n\n${text}\n\n${source.slice(to)}`;
};

// Each page with its blocks filled, as { page, committed, generated }.
export const generatedPages = async () => {
  const pages = [...new Set(BLOCKS.map((block) => block.page))];
  return Promise.all(
    pages.map(async (page) => {
      const committed = read(page);
      const filled = BLOCKS.filter((block) => block.page === page).reduce(
        (text, block) => replaceBlock(text, block.name, block.text()),
        committed
      );
      const config = await resolveConfig(join(ROOT, page));
      return { page, committed, generated: await format(filled, { ...config, filepath: page }) };
    })
  );
};
