// Where the app runs. `hybrid` is a valid kind that no host sends yet; the shell serves it as local.
export type HostKind = 'cloud' | 'local' | 'hybrid';

const KINDS: readonly HostKind[] = ['cloud', 'local', 'hybrid'];

// The one parser of a host kind from the wire: an unknown value is null, never a guess of local.
export const hostKindOf = (value: unknown): HostKind | null =>
  KINDS.find((kind) => kind === value) ?? null;

// The program that shows the shell: a browser tab, or the desktop app window.
export type Platform = 'web' | 'desktop';

// The window width class: `phone` below 760 px, `narrow` below 1100 px, else `wide`.
export type Layout = 'wide' | 'narrow' | 'phone';

// The platform and the live layout, as the shell gives them; `subscribe` fires on a layout change.
export interface ViewSource {
  platform: Platform;
  layout: () => Layout;
  subscribe: (listener: () => void) => () => void;
}

export interface HostInfo {
  kind: HostKind;
  url: string;
}
