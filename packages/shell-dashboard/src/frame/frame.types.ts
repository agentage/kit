import type { HostKind } from '@agentage/app';
import type { ReactNode } from 'react';

export interface NavRow {
  id: string;
  title: string;
  href: string;
  icon: ReactNode;
  current?: boolean;
  // The extension state: `failed` shows a red dot; `at` is a relative time at the right.
  state?: 'running' | 'stopped' | 'failed';
  at?: string;
  // The items under the row: the ones the extension declares, or the open app's pages.
  items?: NavItemView[];
  // `agentage.app.pinned`: listed in the first group, above Apps.
  pinned?: boolean;
  // `agentage.app.settings`: the app's settings page, an entry in the settings dialog.
  settings?: { title: string; href: string };
}

// An item with `group` is a group row: its pages show one level in, and it has no page of its own.
export type NavItemView = PageItem & { icon?: ReactNode; group?: NavItemView[] };

export interface Account {
  // The name, else the email, else the user id; null when signed out.
  label: string | null;
  initials: string;
  // `Local` or `Cloud`: which session is signed in; none when signed out or unknown.
  session?: string | null;
  // Session not read yet: the text is hidden, so its arrival shifts nothing (CLS 0).
  pending?: boolean;
  // The session's sign-out action; with none the account region is plain text, no menu.
  onSignOut?: () => void;
}

export interface Command {
  id: string;
  label: string;
  icon?: ReactNode;
  // The heading the command list shows it under; commands without one go under "Shell".
  group?: string;
  run: () => void;
}

// One page of the open app, listed in the title menu of the actions bar.
export interface PageItem {
  title: string;
  href: string;
  current?: boolean;
}

// One tab of the right panel: a tab of an app's `PanelTab` type.
export interface RightTab {
  id: string;
  kind: 'typed';
  title: string;
  // The app id, the `PanelTab` type and the key of a `typed` tab.
  app?: string;
  type?: string;
  key?: string;
}

// What the host gives beyond discovery and session; demo mode fills it.
export interface ShellExtras {
  // Demo mode: the host select picks in the page, not through the desktop app.
  pickHost?: (kind: HostKind) => void;
  states?: Record<string, { state: NonNullable<NavRow['state']>; at?: string }>;
  // The right panel tab to open on a first load with no `?tab=` (a URL value, as `details`).
  tab?: string;
}

// The user's order of the apps group: `reordered` when it is not the default; set([]) resets it.
export interface AppOrder {
  reordered: boolean;
  set: (ids: string[]) => void;
}
