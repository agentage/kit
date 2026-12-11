import type { ExtensionInfo, HostAdapter } from '@agentage/app';
import { boundRequest, localScopes } from './local-host.js';
import type { SessionAccess } from './session-access.js';

// One adapter for each host kind (J.4.5 row 6); the page holds no token on any of them.
// Local and hybrid: the daemon proxies `/api/{id}/*`, every verb of the own extension.
// Cloud: the program swaps the session cookie for a token; no scope hint, so the api decides.
export const adapterFor = (
  { id, version }: ExtensionInfo,
  { kind, user, auth }: Pick<SessionAccess, 'kind' | 'user' | 'auth'>,
  fetchImpl: typeof fetch,
  url = globalThis.location.origin
): HostAdapter | null =>
  kind && {
    kind,
    url,
    version,
    user,
    scopes: kind === 'cloud' ? [] : localScopes(id),
    request: boundRequest(id, fetchImpl, auth.expired),
    signIn: auth.signIn,
    signOut: auth.signOut,
  };
