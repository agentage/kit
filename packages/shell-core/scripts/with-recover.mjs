// Puts src/boot/recover.ts into a shell page as one inline script; call it before the CSP gets its hashes.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const withRecover = async (html) => {
  const { outputFiles } = await build({
    stdin: {
      contents: "import { recover } from './recover.ts';\nrecover();",
      resolveDir: fileURLToPath(new URL('../src/boot', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'es2022',
    write: false,
  });
  return html.replace('<!--recover-->', () => `<script>${outputFiles[0].text.trim()}</script>`);
};
