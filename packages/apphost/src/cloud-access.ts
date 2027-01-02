import { type Request, type RequestHandler } from 'express';
import { fail } from '@agentage/extension/internal';
import { type CloudAccess } from './cloud-installation.js';
import { type CloudSession } from './cloud-session.js';
import { SIGN_OUT_PATH } from './session.js';

const NO_STORE = { 'Cache-Control': 'no-store' };
const SESSION = '/shell/session';

// A page navigation of a browser: GET (HEAD runs as GET) that asks for HTML.
const isPage = (req: Request) =>
  req.method === 'GET' && req.path !== SESSION && /text\/html/.test(req.headers.accept ?? '');

const isSignOut = (req: Request) => req.method === 'POST' && req.path === SIGN_OUT_PATH;

// true: the request goes on as today (signed out, or the role); false: it is refused.
const allowed = async (access: CloudAccess, session: CloudSession, req: Request) => {
  // No bearer (PAT, desktop, git Basic) carries the role, so none passes.
  if (req.headers.authorization) return false;
  const seen = await session.seen(req);
  return seen === null || seen.role === access.role;
};

// The access key of installation.json: after the public routes, before the shell and the parts.
export const accessGate =
  (access: CloudAccess, session: CloudSession): RequestHandler =>
  async (req, res, next) => {
    if (isSignOut(req) || (await allowed(access, session, req))) return next();
    res.set(NO_STORE);
    if (!req.headers.authorization && isPage(req)) return res.redirect(302, access.else);
    throw fail('FORBIDDEN', `this host is for the ${access.role} role only`);
  };
