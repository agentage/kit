import { setTimeout as sleep } from 'node:timers/promises';
import { requestScope } from '../agcid/current.js';

// What a route or tool declares (api-standards section 5): public, optional (anonymous or a read bearer), or a verb.
export const ACCESS = ['public', 'optional', 'read', 'write', 'admin'] as const;
export type Access = (typeof ACCESS)[number];

export const VERBS = ['read', 'write', 'admin'] as const;

// Where a route or a tool may declare its scope: tools have no optional.
export const badScope = (scope: unknown, allowed: readonly Access[] = ACCESS): string | null =>
  scope === undefined || allowed.includes(scope as Access)
    ? null
    : `scope ${String(scope)}: one of ${allowed.join(', ')}`;

// admin: 'own' keeps an admin route or tool closed to the plain admin scope; elsewhere it means nothing.
export const badAdmin = ({ scope, admin }: { scope?: unknown; admin?: unknown }): string | null =>
  admin === undefined || (admin === 'own' && scope === 'admin')
    ? null
    : "admin: 'own' only, and only with scope admin";

export interface Caller {
  sub: string;
  scopes: readonly string[];
  // The extension a plain admin exchange token was minted for.
  azp?: string;
}

// The token id beside a caller, never on it: the log's session when the client sends no agsid.
const tokenIds = new WeakMap<Caller, string>();

// The token id (jti) of a verified bearer; undefined for a caller with none (a session, a test caller).
export const tokenIdOf = (caller: Caller | null | undefined): string | undefined =>
  caller ? tokenIds.get(caller) : undefined;

export const withJti = (caller: Caller, jti: string | undefined): Caller => {
  if (jti !== undefined) tokenIds.set(caller, jti);
  return caller;
};

// The signed claim sources beside a caller, as the token id is.
const tokenSources = new WeakMap<Caller, readonly string[]>();

// The sources a verified bearer opens: undefined = no claim (all), [] = none, a list = only those.
export const tokenSourcesOf = (caller: Caller | null | undefined): readonly string[] | undefined =>
  caller ? tokenSources.get(caller) : undefined;

export const withSources = (caller: Caller, sources: readonly string[] | undefined): Caller => {
  if (sources !== undefined) tokenSources.set(caller, Object.freeze([...sources]));
  return caller;
};

const wideCallers = new WeakSet<Caller>();

export const asWide = (caller: Caller): Caller => {
  wideCallers.add(caller);
  return caller;
};

// A caller let in by the plain admin scope (an exchange token), not by {id}:admin.
export const isWide = (caller: Caller | null | undefined): boolean =>
  caller ? wideCallers.has(caller) : false;

// The log fields of a plain admin call: the token id and azp, never the token.
export const wideFieldsOf = (caller: Caller | null | undefined) =>
  caller && isWide(caller) ? { admin: { azp: caller.azp, jti: tokenIdOf(caller) } } : {};

// A caller, or a thrown UNAUTHORIZED, FORBIDDEN or UNAVAILABLE (verify-token.ts).
// at: the path of a resource with its own metadata document (an mcp endpoint), named in a 401.
// wide: every operation the request reaches is admin and none is own, so plain admin may pass.
export type TokenCheck = (
  authorization: string | undefined,
  access: Access,
  at?: string,
  wide?: boolean
) => Promise<Caller | null>;

const callers = new WeakMap<object, Caller | null>();

// Also the request scope's sub and session, so every row after the check says who.
export const setCaller = (request: object, caller: Caller | null): void => {
  callers.set(request, caller);
  const scope = requestScope.getStore();
  if (!scope || !caller) return;
  scope.sub = caller.sub;
  scope.session ??= tokenIdOf(caller) ?? null;
};

export const callerOf = (request: object): Caller | null => callers.get(request) ?? null;

// The access the route guard let a request through at; open: the host takes no token by design.
const cleared = new WeakMap<object, Access | 'open'>();

export const setCleared = (request: object, access: Access | 'open'): void =>
  void cleared.set(request, access);

export const clearedAt = (request: object): Access | 'open' | undefined => cleared.get(request);

export const rank = (access: Access): number => ACCESS.indexOf(access);

export const scopeOf = (id: string, access: Access = 'read'): string =>
  access === 'public' ? 'public' : `${id}:${access === 'optional' ? 'read' : access}`;

export const strongest = (needed: readonly Access[]): Access =>
  needed.reduce<Access>((top, access) => (rank(access) > rank(top) ? access : top), 'public');

const VERB = new RegExp(`:(${VERBS.join('|')})$`);

const isAnonymous = (requirement: unknown): boolean =>
  typeof requirement === 'object' && requirement !== null && Object.keys(requirement).length === 0;

// OpenAPI security: [] is public, [{}, {pat}] optional, a scope names the verb; nothing declared needs read.
export const accessOfSecurity = (security: unknown): Access => {
  if (Array.isArray(security) && security.length === 0) return 'public';
  const requirements: unknown[] = Array.isArray(security) ? security : [];
  const scopes = requirements
    .flatMap((requirement: unknown) => Object.values(requirement ?? {}) as unknown[])
    .flat()
    .filter((scope): scope is string => typeof scope === 'string');
  const verbs = scopes.map((scope) => (VERB.exec(scope)?.[1] as Access | undefined) ?? 'read');
  if (requirements.some(isAnonymous)) return verbs.length === 0 ? 'public' : 'optional';
  return verbs.length === 0 ? 'read' : strongest(verbs);
};

// security.md: a failed read of the issuer is tried once more before it counts as an outage.
export const retryOnce = <T>(read: () => Promise<T>, retries = (_err: unknown) => true) =>
  read().catch(async (err: unknown) => {
    if (!retries(err)) throw err;
    await sleep(1000);
    return read();
  });
