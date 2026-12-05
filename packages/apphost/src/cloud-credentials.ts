import { type IncomingHttpHeaders } from 'node:http';

// What the cloud session reads of a request: an express Request fits.
export interface CloudRequest {
  headers: IncomingHttpHeaders;
  socket?: { remoteAddress?: string | undefined } | undefined;
}

// The desktop sends a bearer; the browser sends the auth session cookies.
export type Credential = { cookie: string } | { authorization: string };

// Every auth cookie (session, session data, dont_remember, ...), with or without a __Secure-/__Host- prefix.
const COOKIE = /^(__Secure-|__Host-)?better-auth[.-]/;
// A PAT and git Basic pass to the upstream as sent; any other bearer is exchanged or dropped.
const KEPT_AUTHORIZATION = /^(bearer\s+aga_|basic\s)/i;
const PAT_PREFIX = 'aga_';

const partsOf = (header = '') =>
  header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);

const isAuthCookie = (part: string) => COOKIE.test(part.split('=')[0] ?? '');

// Only the auth session cookies of a Cookie header, or ''.
export const sessionCookies = (header?: string): string =>
  partsOf(header).filter(isAuthCookie).join('; ');

const TOKEN_COOKIE = /^(__Secure-|__Host-)?better-auth[.-]session_token=/;
const PREFIXES = ['__Secure-', '__Host-', ''];

// The one session-token cookie auth reads (the __Secure- name first), or ''; look-alikes never pass.
export const tokenCookie = (header?: string): string => {
  const found = partsOf(header).filter((part) => TOKEN_COOKIE.test(part));
  const rank = (part: string) => PREFIXES.findIndex((prefix) => part.startsWith(`${prefix}better`));
  return found.sort((a, b) => rank(a) - rank(b))[0] ?? '';
};

// Upstream headers on every route: no auth cookie; of the bearers only a PAT or the host's token.
export const withoutCredentials = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const { cookie, authorization, ...rest } = headers;
  const kept = partsOf(cookie).filter((part) => !isAuthCookie(part));
  return {
    ...rest,
    ...(kept.length > 0 && { cookie: kept.join('; ') }),
    ...(authorization && KEPT_AUTHORIZATION.test(authorization) && { authorization }),
  };
};

// One IPv6 client owns a whole /64: it is the prefix, never the single address, that is counted.
const prefixOf = (address: string): string => {
  const ip = address.split('%')[0] ?? '';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  if (!ip.includes(':') || ip.includes('.')) return address;
  const [left = '', right] = ip.split('::');
  const [head, tail] = [left, right ?? ''].map((side) => (side ? side.split(':') : []));
  const fill = Array<string>(Math.max(8 - head!.length - tail!.length, 0)).fill('0');
  const groups = right === undefined ? head! : [...head!, ...fill, ...tail!];
  return `${groups
    .slice(0, 4)
    .map((group) => group.padStart(4, '0').toLowerCase())
    .join(':')}::/64`;
};

// The client address the edge appended last; a client cannot forge the last entry.
export const addressOf = (req: CloudRequest): string => {
  const forwarded = req.headers['x-forwarded-for'];
  const list = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '')).split(',');
  const last = list
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return prefixOf(last ?? req.socket?.remoteAddress ?? '');
};

// A non-PAT bearer (the desktop) or the session cookies; null when the request has none.
export const credentialOf = (req: CloudRequest): Credential | null => {
  const bearer = /^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (bearer) return bearer.startsWith(PAT_PREFIX) ? null : { authorization: `Bearer ${bearer}` };
  const cookie = sessionCookies(req.headers.cookie);
  return cookie ? { cookie } : null;
};

// A sibling page under the cookie domain sends the cookie too: only the host's own pages may use it.
export const foreignPage = (req: CloudRequest, own: string): boolean => {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return true;
  return Boolean(req.headers.origin) && req.headers.origin !== own;
};
