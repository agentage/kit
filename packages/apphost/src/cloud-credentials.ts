import { type IncomingHttpHeaders } from 'node:http';

// What the cloud session reads of a request: an express Request fits.
export interface CloudRequest {
  headers: IncomingHttpHeaders;
  method?: string;
  path?: string;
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

const unquoted = (raw: string): string => {
  const value = raw.trim();
  return value.codePointAt(0) === 34 ? value.slice(1, -1) : value;
};

const decoded = (raw: string): string | undefined => {
  try {
    return decodeURIComponent(unquoted(raw));
  } catch {
    return undefined;
  }
};

// A token value as auth reads it (quotes off, percent-decoded once); undecodable stays as sent.
export const tokenValue = (raw: string): string => decoded(raw) ?? unquoted(raw);

// Drop the port: [v6]:port and v4:port; a zone id too.
const hostOf = (address: string): string => {
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(address)?.[1];
  const v4 = /^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(address)?.[1];
  return (bracket ?? v4 ?? address).split('%')[0] ?? '';
};

// The 8 groups of an IPv6 address, or undefined when it is none.
const groupsOf = (ip: string): string[] | undefined => {
  const [left = '', right, ...extra] = ip.split('::');
  const [head = [], tail = []] = [left, right ?? ''].map((side) => (side ? side.split(':') : []));
  const fill = Array<string>(Math.max(8 - head.length - tail.length, 0)).fill('0');
  const groups = right === undefined ? head : [...head, ...fill, ...tail];
  const valid = extra.length === 0 && groups.length === 8;
  return valid && groups.every((group) => /^[\da-f]{1,4}$/i.test(group)) ? groups : undefined;
};

// One IPv6 client owns a whole /64: it is the prefix, never the single address, that is counted.
const prefixOf = (address: string): string => {
  const ip = hostOf(address);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  const groups = ip.includes(':') && !ip.includes('.') ? groupsOf(ip) : undefined;
  if (!groups) return ip;
  const prefix = groups.slice(0, 4).map((group) => group.padStart(4, '0').toLowerCase());
  return `${prefix.join(':')}::/64`;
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
  // A token value that cannot be decoded is no credential: auth is not asked.
  const bad = partsOf(cookie).some(
    (part) => TOKEN_COOKIE.test(part) && decoded(part.slice(part.indexOf('=') + 1)) === undefined
  );
  return cookie && !bad ? { cookie } : null;
};

// A sibling page under the cookie domain sends the cookie too: only the host's own pages may use it.
export const foreignPage = (req: CloudRequest, own: string): boolean => {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return true;
  return Boolean(req.headers.origin) && req.headers.origin !== own;
};
