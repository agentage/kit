import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import express, { type Express, type Request, type RequestHandler } from 'express';
import { fail, isKnownPage } from '@agentage/extension/internal';
import { appRowOf, hasApp } from './app-files.js';
import { type CliUser } from './cli-user-watch.js';
import { DAEMON_SIGN_OUT } from './daemon-sign-out.js';
import { type Entries } from './entries.js';
import { type ShellCoded } from './shell-coded.js';
import { type ShellEvents } from './shell-events.js';
import { cliUserSource, sessionOf } from './session.js';
import { LOCAL_SIGN_IN, signInPage } from './sign-in-page.js';

// A shell package (@agentage/shell-dashboard or shellDir): dist/ is served; name and version go in discovery.
export interface Shell {
  dir: string;
  package: string;
  version: string;
}

export const readShell = async (dir: string): Promise<Shell> => {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Partial<Shell>;
  if (typeof pkg.version !== 'string' || typeof (pkg as { name?: unknown }).name !== 'string')
    throw new Error(`${dir}/package.json has no name or version: not a shell package`);
  return { dir, package: (pkg as { name: string }).name, version: pkg.version };
};

// First path segments that are daemon routes: an unknown path under them stays a JSON 404.
const OWN = new Set(['api', 'mcp', 'host', 'shell', 'app', 'health', '.well-known']);

export interface PageRule {
  // The first segment names a page the shell can show: an id whose app part is public, or (on a
  // cloud host with a primary extension, D3) a name of no row that the host does not keep.
  // Else the page answers 404.
  isApp(id: string): boolean | Promise<boolean>;
  // The request asks for a page (true), takes any type ('known': a page only at a known page path
  // that names no file), or asks for something else (false).
  wantsPage(req: Request): boolean | 'known';
  // Optional, for a path under a known app: false answers the same document with status 404 (the
  // shell draws "Not found"). Absent: every path under a known app is a page.
  isPage?(path: string): boolean | Promise<boolean>;
}

// The last segment has an extension (`/x.md`, `/llms.txt`): a file, never a page for a loose Accept.
const namesFile = (path: string): boolean => /\.[^/.]+$/.test(path);

// The daemon: HTML before JSON in Accept (no Accept, or */*, is a page too).
export const htmlFirst = (req: Request): boolean => req.accepts(['html', 'json']) === 'html';

const page =
  (shell: Shell, { isApp, wantsPage, isPage }: PageRule, coded?: ShellCoded): RequestHandler =>
  async (req, res, next) => {
    const id = req.path.split('/')[1] ?? '';
    const read = req.method === 'GET' || req.method === 'HEAD';
    const asks = read && !OWN.has(id) && wantsPage(req);
    if (!asks) return next();
    const known = id === '' || (await isApp(id));
    if (asks === 'known' && (!known || namesFile(req.path))) return next();
    const here = known && (!isPage || (await isPage(req.path)));
    res.status(here ? 200 : 404).set('Cache-Control', 'no-cache');
    // The page holds no user data: a coded form is safe to send.
    if (coded && (await coded(req, res, 'index.html'))) return;
    // The daemon names this path: a dot folder above it (~/.agentage) is allowed.
    res.sendFile(
      join(shell.dir, 'dist', 'index.html'),
      { dotfiles: 'allow' },
      (err) => err && next(err)
    );
  };

const notAFile: RequestHandler = (req) => {
  throw fail('NOT_FOUND', `${req.originalUrl} is not a shell file`);
};

// S1.2.1: /, /{id}/* (the shell page, 404 for an id with no app), /shell/*, the session, the events,
// and the page of the Sign in link.
export const shellRoutes = (app: Express, deps: ShellDeps): void => {
  const { shell, entries, events, user, signOut } = deps;
  const source = cliUserSource(user, signOut ? DAEMON_SIGN_OUT : null);
  app.get('/shell/session', async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(sessionOf(source));
  });
  if (signOut) app.post(DAEMON_SIGN_OUT, signOut);
  app.get(LOCAL_SIGN_IN, signInPage);
  app.get('/shell/events', events.stream);
  if (shell)
    shellFiles(app, shell, {
      isApp: (id) => hasApp(entries, id),
      wantsPage: htmlFirst,
      // The daemon has no primary row: the first segment is the app id.
      isPage: async (path) => {
        const [id = '', ...rest] = path.replace(/^\/+/, '').split('/');
        if (id === '') return true;
        const entry = entries.get(id);
        const row = entry && (await appRowOf(entry));
        return !!row && isKnownPage(row, rest.join('/'));
      },
    });
};

// A chunk of the shell build has a hash of its content in its name: it never changes.
const CHUNK = /[\\/]chunk-[0-9A-Z]{8}\.js$/;
const cacheOf = (path: string) =>
  CHUNK.test(path) ? 'public, max-age=31536000, immutable' : 'public, max-age=0';

// /shell/* (the files of dist/) and the page at / and /{id}: the same on the daemon and a cloud host.
// With `coded` (a cloud host) a client that takes br or gzip gets the coded form of a text file.
export const shellFiles = (
  app: Express,
  shell: Shell,
  rule: PageRule,
  coded?: ShellCoded
): void => {
  const files = express.static(join(shell.dir, 'dist'), {
    index: false,
    dotfiles: 'deny',
    setHeaders: (res, path) => res.setHeader('Cache-Control', cacheOf(path)),
  });
  const codedFile: RequestHandler = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.set('Cache-Control', cacheOf(req.path));
    if (await coded?.(req, res, req.path)) return;
    res.removeHeader('Cache-Control');
    next();
  };
  app.use('/shell', ...(coded ? [codedFile] : []), files, notAFile);
  app.use(page(shell, rule, coded));
};

export interface ShellDeps {
  shell?: Shell;
  entries: Entries;
  events: ShellEvents;
  user: CliUser;
  // Absent: no route and no signOut link in the session.
  signOut?: RequestHandler;
}
