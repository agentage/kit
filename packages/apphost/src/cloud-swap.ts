import { type IncomingHttpHeaders } from 'node:http';
import { fail, type Log } from '@agentage/extension/internal';
import { type Access, type Outcome } from './auth-answer.js';
import { type Exchange, type Toll } from './auth-exchange.js';
import { addressOf, type CloudRequest, type Credential } from './cloud-credentials.js';
import { foreignPage, tokenCookie } from './cloud-credentials.js';
import { claimsOf, type ServiceIngest, serviceTokenOf } from './cloud-ingest.js';
import { exchangeTokenOf } from './cloud-pass.js';
import { clock, mark } from './server-timing.js';

// AGENTAGE_EXCHANGE_ALL=1: every credential on a part path becomes a 5 min token of that one id (a service ingest, a plain admin xt_, an xt_ of an accepted id pass).
export type SwapPart = 'api' | 'mcp' | 'connector' | 'files';
export type InputKind = 'cookie' | 'session-jwt' | 'bearer' | 'pat' | 'basic';
export type SwapTarget = { id: string; part: SwapPart; toll?: Toll };
export type Swap = (req: CloudRequest, target: SwapTarget) => Promise<IncomingHttpHeaders>;
type Presented = { credential: Credential; kind: InputKind } | null;

// The part's own CORS (kit PUBLIC_CORS): a browser client can read a refusal the router made.
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'agcid, ETag, Retry-After, RateLimit, WWW-Authenticate',
};
const JWT = /^[\w-]+\.([\w-]+)\.[\w-]+$/;
const VISIBLE = /^[\x21-\x7e]+$/;

// Not verified here: auth verifies every input; this only stops a replayed xt_ before auth.
export const jtiOf = (token: string): string | undefined => {
  const payload = JWT.exec(token.replace(/^aga_/, ''))?.[1] ?? '';
  try {
    const jti: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.jti;
    return typeof jti === 'string' ? jti : undefined;
  } catch {
    return undefined;
  }
};

// at: the path of the protected resource, '' for the origin.
export const bearerAt = (own: string, at: string) =>
  `Bearer resource_metadata="${own}/.well-known/oauth-protected-resource${at}"`;

// The WWW-Authenticate a part sends itself (kit verify-token.ts, api/files.ts).
const challengeOf = (own: string, { part, id }: SwapTarget) => {
  if (part === 'files') return 'Basic realm="agentage"';
  return bearerAt(own, part === 'api' ? '' : `/${part}/${id}`);
};

export const refusedWith = (challenge: string, message = 'Invalid token') =>
  fail('UNAUTHORIZED', message, { headers: { ...CORS, 'WWW-Authenticate': challenge } });

const unauthorized = (own: string, target: SwapTarget) => refusedWith(challengeOf(own, target));

const kindOf = (token: string, basic: boolean): InputKind | undefined => {
  if (!VISIBLE.test(token) || jtiOf(token)?.startsWith('xt_')) return undefined;
  if (basic) return 'basic';
  if (token.startsWith('aga_')) return 'pat';
  return JWT.test(token) ? 'session-jwt' : 'bearer';
};

// git sends the token as the Basic password (kit api/files.ts bearerOf).
export const tokenOf = (header: string): [token: string, basic: boolean] | undefined => {
  const [scheme = '', value = '', ...rest] = header.trim().split(/\s+/);
  if (rest.length > 0 || !value) return undefined;
  if (scheme.toLowerCase() === 'bearer') return [value, false];
  const pair = scheme.toLowerCase() === 'basic' ? Buffer.from(value, 'base64').toString() : '';
  return pair.includes(':') ? [pair.slice(pair.indexOf(':') + 1), true] : undefined;
};

// A sent Authorization is the credential (unreadable: 401); a cookie only on /api of a sign-in host.
const presentedOf = (
  req: CloudRequest,
  target: SwapTarget,
  own: string,
  on: boolean
): Presented => {
  const header = req.headers.authorization;
  if (header !== undefined) {
    const [token = '', basic = false] = tokenOf(header) ?? [];
    const kind = kindOf(token, basic);
    if (!kind) throw unauthorized(own, target);
    return { credential: { authorization: `Bearer ${token}` }, kind };
  }
  const cookie = on && target.part === 'api' ? tokenCookie(req.headers.cookie) : '';
  if (!cookie) return null;
  if (foreignPage(req, own)) throw fail('FORBIDDEN', 'not a page of this host');
  return { credential: { cookie }, kind: 'cookie' };
};

// Admin is probed only where it can be held (a cookie, a session JWT) and only on /api.
// A cookie on a row with `admin: true` asks the plain admin token alone: a refusal never falls to write.
const levelsOf = (kind: InputKind, part: SwapPart, wide: boolean): Access[] => {
  if (part !== 'api') return ['held'];
  if (kind === 'cookie' && wide) return ['wide'];
  if (kind === 'cookie') return ['admin', 'write'];
  return kind === 'session-jwt' ? ['admin', 'held'] : ['held'];
};

export const bareHeaders = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const drop = new Set(['cookie', 'authorization', 'proxy-authorization']);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name)));
};

const refusal = (outcome: Outcome, own: string, target: SwapTarget) =>
  outcome === false
    ? fail('FORBIDDEN', 'This credential cannot use this extension', { headers: CORS })
    : unauthorized(own, target);

// auth's 429 (auth-answer.ts `limited`) reaches the client as a 429; any other failure as thrown.
const limitedTo = (err: unknown) => {
  const limited = (err as { limited?: unknown }).limited;
  if (typeof limited !== 'number') return err;
  return fail('RATE_LIMITED', 'Too many sign-in checks', { retryAfter: limited, headers: CORS });
};

// Unverified on purpose: it only picks a plain admin xt_ bearer to pass as sent; the extension verifies it.
export const plainAdminOf = (req: CloudRequest): string | undefined => {
  const token = /^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
  const { jti, scope, via, act } = claimsOf(token);
  const actor = via === 'actor' || act !== undefined;
  return String(jti).startsWith('xt_') && scope === 'admin' && !actor ? token : undefined;
};

// The upstream gets Bearer aga_<xt> of target.id, a token passed as sent, or nothing; a refused credential is never anonymous.
export const createSwap =
  (
    exchange: Exchange,
    own: string,
    signIn: boolean,
    ingest: ServiceIngest = {},
    wide: ReadonlySet<string> = new Set(),
    accepts: ReadonlySet<string> = new Set()
  ): Swap =>
  async (req, target) => {
    const service = target.part === 'api' && serviceTokenOf(req, target.id, ingest);
    const plain = target.part === 'api' && signIn && plainAdminOf(req);
    const forwardable = target.part === 'api' || target.part === 'mcp';
    const forwarded = forwardable && signIn && exchangeTokenOf(req, target.id, accepts);
    const passed = service || plain || forwarded;
    if (passed) return { ...bareHeaders(req.headers), authorization: `Bearer ${passed}` };
    const presented = presentedOf(req, target, own, signIn);
    const rest = bareHeaders(req.headers);
    if (!presented) return rest;
    const { credential, kind } = presented;
    const levels = levelsOf(kind, target.part, wide.has(target.id));
    const since = clock();
    let miss = false;
    const missed = () => void (miss = true);
    const from = addressOf(req);
    const call = exchange.outcome(credential, target.id, levels, from, kind, missed, target.toll);
    const outcome = await call.catch((err: unknown) => Promise.reject(limitedTo(err)));
    mark(req, 'exchange', since, miss);
    if (!outcome) throw refusal(outcome, own, target);
    return { ...rest, authorization: `Bearer ${outcome.token}` };
  };

// One line per token auth made: the input kind and the token's jti, never a value.
export const mintedLog = (log?: Log) => (token: string, id: string, input: string) =>
  log?.info('router exchange', { input, extension: id, jti: jtiOf(token) ?? 'unknown' });
