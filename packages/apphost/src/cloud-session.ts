import { type IncomingHttpHeaders } from 'node:http';
import { type RequestHandler } from 'express';
import { fail, type Log } from '@agentage/extension/internal';
import { createExchange, type Exchange, type Toll } from './auth-exchange.js';
import { createAddressLimit, createBudget } from './exchange-budget.js';
import { createIdentityRead, type IdentityRead } from './auth-identity-cache.js';
import { type Seen } from './auth-identity.js';
import {
  addressOf,
  type CloudRequest,
  credentialOf,
  foreignPage,
  withoutCredentials,
} from './cloud-credentials.js';
import { ADMIN_ROLE, type ProviderId } from './cloud-installation.js';
import { issuerOf } from './cloud-env.js';
import { createCloudSignOut } from './cloud-sign-out.js';
import { type ServiceIngest } from './cloud-ingest.js';
import { createSwap, mintedLog, type Swap } from './cloud-swap.js';
import { refusingRevoked, type RevokedList } from './revoked-list.js';
import { type ProviderLink, type Session, sessionOf, type SignInSource } from './session.js';

export const CLOUD_SIGN_OUT = '/shell/sign-out';

export interface CloudSessionOptions {
  // AGENTAGE_ISSUER; a value that is not an https origin means no sign-in on this host.
  issuer?: string | null | undefined;
  // The local run (LOCAL_FLAG): the dev issuer over http is taken too.
  local?: boolean;
  // AGENTAGE_URL: the origin of this host's own pages.
  own: string;
  fetcher?: typeof fetch;
  // AGENTAGE_EXCHANGE_ALL: every part credential is swapped (cloud-swap.ts); off, today's rules.
  exchangeAll?: boolean;
  // AGENTAGE_EXCHANGE_BUDGET: auth's exchange limit per 15 minutes; 80 percent of it is the soft ceiling.
  exchangeBudget?: number;
  // AGENTAGE_ROUTER_KEY_FILE: sent to auth on the exchange call only.
  routerKey?: string;
  // The rows with a serviceIngest key: those paths take a service token as sent (cloud-ingest.ts).
  serviceIngest?: ServiceIngest;
  // The ids of rows with `admin: true`: a cookie session gets auth's plain admin token there.
  adminRows?: ReadonlySet<string>;
  // The installation key `accepts`: ids whose /api and /mcp take an exchange token of that id as sent.
  accepts?: ReadonlySet<string>;
  // The ids of revoked tokens (revoked-list.ts); none: a used token holds until its exchange token ends.
  revoked?: Pick<RevokedList, 'has'>;
  // The installation key shell.preferences: the session of a signed-in user names it.
  preferences?: string;
  // The installation key shell.hosts: the session of an admin names them.
  hosts?: string[];
  // The installation key shell.providers: the session of a signed-out visitor links to them.
  providers?: ProviderId[];
  log?: Log;
}

// Exchange-all reuses a token only with 120 s left, so a handler can still make data calls with it.
export const EXCHANGE_ALL_EARLY_MS = 120_000;

export interface CloudSession {
  // GET /shell/session: the keys of Session, kind cloud.
  answer(req: CloudRequest): Promise<Session>;
  // The upstream headers of `id`: no auth cookie; a PAT stays; a session or a desktop bearer becomes the token.
  headersFor(req: CloudRequest, id: string, toll?: Toll): Promise<IncomingHttpHeaders>;
  // The cached identity read with the role: null when signed out or with no session credential.
  seen(req: CloudRequest): Promise<Seen>;
  swap?: Swap; // only with exchangeAll
  // The token of a remote api row (cloud-remote.ts): the swap rules on every host.
  forward: Swap;
  signOut: RequestHandler;
}

const forgetNone = { forget: () => undefined };
const noOne = async () => null;
const noExchange: Exchange = Object.assign(async () => null, forgetNone, { outcome: noOne });
const noIdentity: IdentityRead = Object.assign(async () => null, forgetNone, { seen: noOne });
const signedOut = { exchange: noExchange, identity: noIdentity };

// One address limit for both: a miss of either read costs one of the 30 a minute.
const authOf = (issuer: string | null, o: CloudSessionOptions) => {
  if (!issuer) return signedOut;
  const options = { issuer, allow: createAddressLimit(), ...(o.fetcher && { fetcher: o.fetcher }) };
  const keyed = o.routerKey && { routerKey: o.routerKey };
  const all = o.exchangeAll && {
    earlyMs: EXCHANGE_ALL_EARLY_MS,
    minted: mintedLog(o.log),
    budget: createBudget(o.exchangeBudget),
  };
  const exchange = createExchange({ ...options, ...all, ...keyed });
  return {
    exchange: o.revoked ? refusingRevoked(exchange, o.revoked) : exchange,
    identity: createIdentityRead(options),
  };
};

const headersOf =
  (exchange: Exchange, own: string) =>
  async (req: CloudRequest, id: string, toll?: Toll): Promise<IncomingHttpHeaders> => {
    const credential = credentialOf(req);
    if (!credential) return withoutCredentials(req.headers);
    if ('cookie' in credential && foreignPage(req, own))
      throw fail('FORBIDDEN', 'not a page of this host');
    // Admin covers write: auth refuses a non-admin with 403 and write follows.
    const ask = [credential, id, ['admin', 'write'], addressOf(req)] as Parameters<Exchange>;
    const data = await exchange.outcome(...ask, undefined, undefined, toll);
    const rest = withoutCredentials(req.headers);
    delete rest.authorization;
    // The exchanged token is an aga_ bearer: a second filter at the proxy keeps it.
    return data ? { ...rest, authorization: `Bearer ${data.token}` } : rest;
  };

interface Links {
  issuer: string | null;
  signIn: string | null;
  preferences?: string | undefined;
  hosts?: string[] | undefined;
  providers?: ProviderLink[] | undefined;
}

// Auth's own provider links; it comes back to this host's root, as `signIn` does.
const providerLinks = (issuer: string, own: string, ids: ProviderId[]): ProviderLink[] =>
  ids.map((id) => {
    const query = new URLSearchParams({ provider: id, redirect: `${own}/` });
    return { id, href: `${issuer}/sign-in/social?${query}` };
  });

// The user of the session needs no extension id: a host name is never one.
const answerOf =
  (identity: IdentityRead, { issuer, signIn, preferences, hosts, providers }: Links) =>
  async (req: CloudRequest): Promise<Session> => {
    const credential = credentialOf(req);
    const seen = credential && (await identity.seen(credential, addressOf(req)));
    // The role is the user's own (a cookie session only), so no bearer gets the hosts.
    const user = seen ? { ...seen.user, ...(seen.role && { role: seen.role }) } : null;
    const source: SignInSource = {
      kind: 'cloud',
      user: () => user,
      signIn,
      // Only a cookie session can sign out here; the desktop signs out on its own.
      signOut: issuer && credential && 'cookie' in credential ? CLOUD_SIGN_OUT : null,
    };
    return {
      ...sessionOf(source),
      ...(user && preferences && { preferences }),
      ...(seen?.role === ADMIN_ROLE && hosts && { hosts }),
      ...(!user && providers && { providers }),
    };
  };

// The cloud sign-in source of the session module (J.4.4): an identity read; an exchange per api id.
export const createCloudSession = (options: CloudSessionOptions): CloudSession => {
  const issuer = issuerOf(options.issuer ?? undefined, options.local ?? false);
  // The Origin header is an origin: a trailing slash in AGENTAGE_URL must not refuse every POST.
  const own = new URL(options.own).origin;
  const { exchange, identity } = authOf(issuer, options);
  const signIn = issuer && `${issuer}/sign-in?next=${encodeURIComponent(`${own}/`)}`;
  const signOut = createCloudSignOut({
    issuer,
    own,
    forget: (credential) => {
      exchange.forget(credential);
      identity.forget(credential);
    },
    ...(options.fetcher && { fetcher: options.fetcher }),
  });
  const { preferences, hosts, providers: ids } = options;
  const providers = issuer && ids ? providerLinks(issuer, own, ids) : undefined;
  const answer = answerOf(identity, { issuer, signIn, preferences, hosts, providers });
  const swap = options.exchangeAll
    ? {
        swap: createSwap(
          exchange,
          own,
          issuer !== null,
          options.serviceIngest,
          options.adminRows,
          options.accepts
        ),
      }
    : {};
  const forward = createSwap(exchange, own, issuer !== null);
  const seen = async (req: CloudRequest) => {
    const credential = credentialOf(req);
    return credential ? identity.seen(credential, addressOf(req)) : null;
  };
  return { answer, seen, headersFor: headersOf(exchange, own), signOut, forward, ...swap };
};
