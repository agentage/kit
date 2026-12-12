import { type PagesEntry, type PagesSite } from './pages.js';

// The paths of a static export's own not-found page (Next.js writes 404.html, or 404/index.html).
export const NOT_FOUND_PATHS: ReadonlySet<string> = new Set(['/404', '/404.html']);

const STYLE = [
  ':root{color-scheme:light dark;--bg:#fafafa;--fg:#18181b;--muted:#71717a;--accent:#6d5dfc}',
  '@media (prefers-color-scheme:dark){:root{--bg:#0b0b0f;--fg:#ececf1;--muted:#a1a1aa;--accent:#8b7dff}}',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);',
  'font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}',
  'main{text-align:center;padding:2rem}p{margin:0 0 1.25rem;color:var(--muted)}',
  'h1{font-size:22px;font-weight:600;margin:0 0 .5rem}a{color:var(--accent)}',
].join('');

// The kit's one 404 page: no script, no echo of the path, not indexed.
export const NOT_FOUND_PAGE = [
  '<!doctype html>',
  '<html lang="en"><head><meta charset="utf-8"><title>Page not found</title>',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  `<meta name="robots" content="noindex"><style>${STYLE}</style></head>`,
  '<body><main><h1>Page not found</h1><p>There is no page at this address.</p>',
  '<a href="/">Go to the start page</a></main></body></html>',
  '',
].join('\n');

const html = (entry: PagesEntry | undefined) => {
  if (typeof entry === 'string' || entry instanceof Uint8Array) return entry;
  return entry && 'type' in entry && entry.type.startsWith('text/html') ? entry.body : undefined;
};

// The entry that answers a 404: the site's own HTML page (`/404`, else `/404.html`) or the kit page.
export const notFoundOf = (site: PagesSite): { key?: string; body: string | Uint8Array } => {
  for (const key of ['/404', '/404.html']) {
    const body = html(site[key]);
    if (body !== undefined) return { key, body };
  }
  return { body: NOT_FOUND_PAGE };
};
