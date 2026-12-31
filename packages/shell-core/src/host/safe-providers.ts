import { returnHere, safeSignIn } from './safe-sign-in.js';

export const PROVIDER_IDS = ['github', 'google', 'microsoft'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export interface ProviderLink {
  id: ProviderId;
  href: string;
}

const linkOf = (row: unknown, page: string): ProviderLink | null => {
  const { id, href } = (row ?? {}) as { id?: unknown; href?: unknown };
  const known = PROVIDER_IDS.find((p) => p === id);
  const safe = safeSignIn(href, new URL(page).origin);
  return known && safe ? { id: known, href: returnHere(safe, page) } : null;
};

// The session `providers`, back to the open page: a row with an unknown id, an unsafe link or an
// id listed before is dropped; none left: none.
export const safeProviders = (value: unknown, page: string): ProviderLink[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const links = value.map((row) => linkOf(row, page)).filter((l) => l !== null);
  const first = links.filter((l, i) => links.findIndex((x) => x.id === l.id) === i);
  return first.length > 0 ? first : undefined;
};
