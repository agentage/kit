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
}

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

export interface AsideState {
  title: string;
  // The reserved key; `inbox` hides the app's aside content.
  key?: string;
  // Called by the close button and Escape.
  onClose: () => void;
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

// The open app's titled nav list: one row per item, below the app rows.
export interface NavSectionView {
  title: string;
  items: (PageItem & { icon: ReactNode; meta?: string; depth?: number })[];
}

export type RightTabKind = 'details' | 'inspect' | 'inbox' | 'app' | 'typed';

// One tab of the right panel: an aside key (the app's aside region), an app panel or a typed tab.
export interface RightTab {
  id: string;
  kind: RightTabKind;
  title: string;
  // The app id of an `app` or `typed` tab.
  app?: string;
  // The `PanelTab` type and the key of a `typed` tab.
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
  tabs?: RightTab[];
  // The body of an `app` tab; without it the tab shows a short placeholder.
  panel?: (app: string) => ReactNode;
  usage?: UsageData;
}

export interface UsageData {
  percent: number;
  resets: string;
  // Calls per day, Monday first.
  days: { day: string; calls: number }[];
  byApp: { app: string; calls: number; tokens: string }[];
}

// The bottom slot bar: the title and count the app gives; the shell adds no content.
export interface BottomState {
  title: string;
  count?: number;
}
