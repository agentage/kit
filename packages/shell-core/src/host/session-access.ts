import { hostKindOf, type AppUser, type HostKind } from '@agentage/app';
import { useMemo } from 'react';
import type { Session, SessionUser, ShellDeps } from './host.types.js';
import { safeHosts } from './safe-hosts.js';
import { type ProviderLink, safeProviders } from './safe-providers.js';
import { returnHere, safePath, safeSignIn } from './safe-sign-in.js';
import { signOut } from './sign-out.js';

// After a session read for a 401, more 401s within this time read nothing: one read per burst.
const EXPIRED_QUIET_MS = 1_500;

export interface ShellAuth {
  signIn: () => void;
  signOut: () => Promise<void>;
  // An api answered 401: read the session again, one read for a burst; resolves when read.
  expired: () => Promise<void>;
}

// The session as the shell uses it: read once here, for the account area and every app adapter.
export interface SessionAccess {
  session: Session | null;
  state: 'pending' | 'in' | 'out';
  kind: HostKind | null;
  user: AppUser | null;
  // The name, else the email, else the user id; null when signed out.
  label: string | null;
  // Signed out: the checked sign-in link, back to this page. Signed in: the checked sign-out path.
  signIn?: string;
  signOut?: string;
  // The checked path of the preferences api; none: the host names none.
  preferences?: string;
  // The checked host names an admin switches between; none: no switch.
  hosts?: string[];
  // Signed out: the checked provider links, back to this page; none: the host names none.
  providers?: ProviderLink[];
  auth: ShellAuth;
}

export const appUserOf = (user: SessionUser | null | undefined): AppUser | null =>
  user
    ? {
        id: user.id,
        ...(user.email ? { email: user.email } : {}),
        ...(user.name ? { name: user.name } : {}),
      }
    : null;

// A running read is joined; a finished one shuts the door for `quietMs`.
export const oneReadPerBurst = (
  read: () => Promise<void>,
  quietMs = EXPIRED_QUIET_MS,
  now = Date.now
): (() => Promise<void>) => {
  let running: Promise<void> | null = null;
  let done = -Infinity;
  return () => {
    if (running) return running;
    if (now() - done < quietMs) return Promise.resolve();
    running = read().finally(() => ((done = now()), (running = null)));
    return running;
  };
};

// `base` is the checked link as the host sent it; `signIn` returns to the page open now.
const linksOf = (session: Session | null, user: AppUser | null) => {
  const { origin, href } = location;
  const base = user ? undefined : safeSignIn(session?.signIn, origin);
  return {
    base,
    signIn: base && returnHere(base, href),
    signOut: user ? safePath(session?.signOut, origin) : undefined,
    preferences: user ? safePath(session?.preferences, origin) : undefined,
    hosts: user ? safeHosts(session?.hosts) : undefined,
    providers: user ? undefined : safeProviders(session?.providers, href),
  };
};

const useShellAuth = (
  deps: ShellDeps,
  links: { base?: string; signOut?: string },
  reload: () => Promise<void>
): ShellAuth => {
  const expired = useMemo(() => oneReadPerBurst(reload), [reload]);
  const { base, signOut: out } = links;
  // Keyed on the host's link, not on this page: a route change keeps the adapters.
  return useMemo(
    () => ({
      signIn: () => (base ? location.assign(returnHere(base, location.href)) : void expired()),
      signOut: () => (out ? signOut(deps, out, reload) : Promise.resolve()),
      expired,
    }),
    [base, out, deps, reload, expired]
  );
};

export const useSessionAccess = (
  deps: ShellDeps,
  session: Session | null,
  reload: () => Promise<void>
): SessionAccess => {
  const user = useMemo(() => appUserOf(session?.user), [session]);
  const { base, ...links } = linksOf(session, user);
  const auth = useShellAuth(deps, { base, signOut: links.signOut }, reload);
  return {
    session,
    state: !session ? 'pending' : user ? 'in' : 'out',
    kind: hostKindOf(session?.host?.kind),
    user,
    label: user ? (user.name ?? user.email ?? user.id) : null,
    ...links,
    auth,
  };
};
