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

export type NavItemView = PageItem & { icon?: ReactNode };

export interface Account {
  // The name, else the email, else the user id; null when signed out.
  label: string | null;
  initials: string;
  // Session not read yet: the text is hidden, so its arrival shifts nothing (CLS 0).
  pending?: boolean;
  // Routes of the account extension; a missing one hides its menu item.
  links?: { settings?: string; tokens?: string; signOut?: string };
  // A cloud host's sign-in page; signed out with it, the account region is a Sign in link.
  signIn?: string;
  // The session's sign-out action; it takes the place of the account extension's Sign out link.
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

// What the host gives beyond discovery and session; demo mode fills all of it.
export interface ShellExtras {
  demo?: boolean;
  plan?: string;
  userId?: string;
  hostKind?: 'local' | 'cloud';
  states?: Record<string, { state: NonNullable<NavRow['state']>; at?: string }>;
  notices?: { app: string; text: string; kind?: 'info' | 'ok' | 'error' }[];
  // The right panel tab to open on a first load with no `?tab=` (a URL value, as `details`).
  tab?: string;
  usage?: UsageData;
}

export interface UsageData {
  percent: number;
  resets: string;
  // Calls per day, Monday first.
  days: { day: string; calls: number }[];
  byApp: { app: string; calls: number; tokens: string }[];
}
