import { type IncomingMessage } from 'node:http';
import { type Express, type RequestHandler } from 'express';
import { z } from 'zod';
import { isAudience } from '../auth/part-auth.js';
import { type Env } from '../runtime/build-info.js';
import { analyticsOf } from '../server/analytics.js';
import { createPartApp, type PartAppBase } from '../server/app.js';
import { siteScriptHashes } from './inline-hashes.js';
import { NOT_FOUND_PATHS, notFoundOf } from './not-found.js';
import { type PagesEntry, type PagesSite } from './pages.js';
import { typeOf } from './types.js';

export interface PagesAppOptions extends PartAppBase {
  site: PagesSite;
  // CSP sources a page may load scripts from and call: the issuer and the audience (platformSources).
  platform?: string[];
}

const WEB = ['http:', 'https:'];
const webUrl = (url: string | undefined) => {
  const parsed = url && URL.canParse(url) ? new URL(url) : undefined;
  return parsed && WEB.includes(parsed.protocol) ? parsed : undefined;
};

// A shell page talks to auth and mounts widgets from its siblings: the platform's own hosts only.
export const platformSources = (env: Env): string[] => {
  const issuer = webUrl(env['AGENTAGE_ISSUER'])?.origin;
  const scheme = webUrl(env['AGENTAGE_ORIGIN'])?.protocol ?? 'https:';
  const audience = env['AGENTAGE_AUDIENCE'] ?? '';
  return [issuer, isAudience(audience) ? `${scheme}//${audience}` : undefined].filter(
    (source): source is string => Boolean(source)
  );
};

const BODY = z.union([z.string(), z.instanceof(Uint8Array)]);
const ENTRY = z.union([
  BODY,
  z.object({ type: z.string().min(1), body: BODY }),
  // A host then a path: no userinfo, query or fragment, so nothing appended reaches the host.
  z.object({ redirect: z.string().regex(/^https?:\/\/[^/?#@\\]+\/[^?#]*$/) }),
]);
const KEY = /^\/[A-Za-z0-9._~$/-]*$|^(?:\/[A-Za-z0-9._~$-]+)+\/\*$/;
const SiteSchema = z.record(z.string().regex(KEY), ENTRY).superRefine((site, ctx) => {
  for (const [key, entry] of Object.entries(site)) {
    const to = typeof entry === 'object' && 'redirect' in entry ? entry.redirect : '/';
    if (key.endsWith('/*') && !to.endsWith('/'))
      ctx.addIssue({ code: 'custom', path: [key, 'redirect'], message: 'a /* redirect ends in /' });
  }
});

const lookup = (site: PagesSite, path: string) => {
  if (site[path] !== undefined) return { entry: site[path], rest: '', key: path };
  const key = Object.keys(site)
    .filter((k) => k.endsWith('/*') && path.startsWith(k.slice(0, -1)))
    .sort((a, b) => b.length - a.length)[0];
  return key
    ? { entry: site[key] as PagesEntry, rest: path.slice(key.length - 1), key }
    : undefined;
};

export { NOT_FOUND_PAGE } from './not-found.js';

// express sends a Buffer as bytes but a plain Uint8Array as JSON.
const bytes = (body: string | Uint8Array) =>
  typeof body === 'string' ? body : Buffer.from(body.buffer, body.byteOffset, body.length);

// The Next.js folder of files with a content hash in the name: a new content is a new path.
const HASHED = '/_next/static/';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const serve =
  (site: PagesSite): RequestHandler =>
  (req, res, next) => {
    const found = NOT_FOUND_PATHS.has(req.path) ? undefined : lookup(site, req.path);
    if (!found) return next();
    const { entry, rest, key } = found;
    res.locals['route'] = key;
    const query = req.originalUrl.indexOf('?');
    if (typeof entry === 'object' && 'redirect' in entry)
      return res.redirect(
        308,
        entry.redirect + rest + (query < 0 ? '' : req.originalUrl.slice(query))
      );
    const { type, body } = typeof entry === 'object' && 'type' in entry ? entry : { body: entry };
    res.type(type ?? typeOf(req.path));
    // A /* page over the folder is no hashed file, whatever path asked for it.
    const hashed = key.startsWith(HASHED) && !key.endsWith('/*');
    res.setHeader('Cache-Control', hashed ? IMMUTABLE : 'no-cache');
    res.send(bytes(body));
  };

// Every unknown path, and the not-found page's own addresses: status 404, the site's page or the kit's.
const missing =
  (page: string | Uint8Array): RequestHandler =>
  (_req, res) => {
    res.status(404).type('html').set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    res.send(bytes(page));
  };

// Everything the gateway does not reserve comes here: a site map entry (typed by its extension), or an HTML 404.
export const createPagesApp = (options: PagesAppOptions): Express => {
  const site = SiteSchema.parse(options.site);
  const hashes = siteScriptHashes(site);
  const platform = options.platform ?? [];
  const analytics = analyticsOf(options.pkg);
  const notFound = notFoundOf(site);
  // The hashes of the entry that answers (also under a /* key), else the not-found page's.
  const keyOf = (path: string) =>
    (NOT_FOUND_PATHS.has(path) ? undefined : lookup(site, path)?.key) ?? notFound.key;
  const scripts = (req: IncomingMessage) => {
    // The raw path, as `serve` reads it: no dot segment resolved.
    const key = keyOf((req.url ?? '/').split('?')[0] ?? '/');
    return [
      "'self'",
      ...platform,
      ...(analytics?.script ?? []),
      ...((key && hashes.get(key)) ?? []),
    ].join(' ');
  };
  return createPartApp({
    ...options,
    part: 'pages',
    helmet: {
      contentSecurityPolicy: {
        directives: {
          scriptSrc: [scripts],
          connectSrc: ["'self'", ...platform, ...(analytics?.connect ?? [])],
          ...(analytics && { imgSrc: ["'self'", 'data:', ...analytics.img] }),
          upgradeInsecureRequests: null,
        },
      },
    },
    mount: (app) => {
      app.get(/.*/, serve(site));
      app.get(/.*/, missing(notFound.body));
    },
  });
};
