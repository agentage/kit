import { type CliUser } from './cli-user-watch.js';
import { LOCAL_SIGN_IN } from './sign-in-page.js';

// The sign-out path of both host kinds.
export const SIGN_OUT_PATH = '/shell/sign-out';

// The kind of the app host that answers: a machine (the daemon) or a cloud host (J.4.4).
export type HostKind = 'local' | 'cloud';

export interface SessionUser {
  id: string;
  email?: string;
  // The auth role of a cloud cookie session; the daemon and a bearer send none.
  role?: string;
}

// One sign-in provider: its id and auth's link that starts it.
export interface ProviderLink {
  id: string;
  href: string;
}

// GET /shell/session on every host kind: the first four keys, always; a link the host has not is null.
export interface Session {
  host: { kind: HostKind };
  signIn: string | null;
  signOut: string | null;
  user: SessionUser | null;
  // Signed in on a cloud host with the key shell.preferences; no key otherwise, never null.
  preferences?: string;
  // An admin on a cloud host with the key shell.hosts; no key for anyone else.
  hosts?: string[];
  // Signed out on a cloud host with the key shell.providers; no key otherwise.
  providers?: ProviderLink[];
}

// Where the signed-in user comes from: the cli user on a machine, the auth session read on a cloud host.
export interface SignInSource {
  kind: HostKind;
  user(): SessionUser | null;
  // null: a cloud host with no issuer has no sign-in to offer.
  signIn: string | null;
  signOut: string | null;
}

export const sessionOf = (source: SignInSource): Session => {
  const user = source.user();
  return {
    host: { kind: source.kind },
    signIn: user ? null : source.signIn,
    signOut: user ? source.signOut : null,
    user,
  };
};

const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined);

// K9: the user the children run as (issuer checked in cli-user.ts) and the email of its auth.json.
export const shownUserOf = ({ sub, text }: CliUser): SessionUser | null => {
  if (sub === undefined) return null;
  let shown: Record<string, unknown> = {};
  try {
    shown = (JSON.parse(text ?? '') as { user?: Record<string, unknown> }).user ?? {};
  } catch {
    // the sub alone
  }
  const email = textOf(shown['email']);
  return { id: sub, ...(email && { email }) };
};

// The daemon: the cli user; sign-in is the page that says to run agentage setup.
export const cliUserSource = (user: CliUser, signOut: string | null = null): SignInSource => ({
  kind: 'local',
  user: () => shownUserOf(user),
  signIn: LOCAL_SIGN_IN,
  signOut,
});
