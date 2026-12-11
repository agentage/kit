import type { ReactNode } from 'react';

// The contract between an app and the shell that mounts it; the shell fills it, the app reads it.
// `lead` is the left of the actions bar (back, tree toggle, breadcrumb); `actions` the right group.
// The page itself is the app root (`main`); the shell owns the inbox and the notices.
export type RegionName = 'lead' | 'actions' | 'side' | 'aside' | 'bottom';

// The aside opens only with a reserved key; the shell puts it in the URL (`?details=1`).
export type AsideKey = 'inspect' | 'details' | 'inbox';

export type NoticeKind = 'info' | 'ok' | 'error';

export interface Notice {
  text: string;
  kind?: NoticeKind;
}

export interface AppUser {
  id: string;
  name?: string;
  email?: string;
}

// What the shell does for an app: notices, the aside and its own pages.
export interface ShellPort {
  notify: (notice: Notice) => void;
  openAside: (key: AsideKey) => void;
  closeAside: () => void;
  // A page of the app: `navigate('runs/7')` goes to `/{id}/runs/7`.
  navigate: (page: string) => void;
  // The app's pages: the actions bar title becomes a menu of them ("Overview ⌄").
  setPages: (pages: PageLink[]) => void;
  // The items of the "..." menu next to the title; null or none hides the "..." button.
  setMenu: (items: MenuEntry[] | null) => void;
  // A titled list of items in the nav panel below the app rows; null removes it.
  setNavSection: (section: NavSection | null) => void;
  // The left navbar of a docs shell: groups of links; null removes it.
  setNav: (groups: NavSection[] | null) => void;
  // The bottom bar: the app gives its title and count; null hides the bottom region.
  setBottomBar: (bar: BottomBar | null) => void;
  // Opens the app's `<Popup id>`; the open popup of any app or of the shell closes first.
  openPopup: (id: string) => void;
  // Closes the open popup when it is one of this app's.
  closePopup: () => void;
  // Opens a right panel tab of a `<PanelTab type>`; the same type and key focuses the open tab.
  openTab: (type: string, options?: PanelTabOptions) => void;
  // Closes the tab of that type and key; with no key, every tab of that type.
  closeTab: (type: string, key?: string) => void;
}

export type PopupSize = 'sm' | 'md' | 'lg';

// What the shell keeps of a mounted `<Popup>`; the key is `{app id}:{popup id}`.
export interface PopupSpec {
  title: string;
  size: PopupSize;
  onClose: () => void;
}

// `key` tells tabs of one type apart (a note path); '' is the default tab of the type.
export interface PanelTabOptions {
  key?: string;
  title?: string;
}

// What the shell keeps of a mounted `<PanelTab>`; the key is `{app id}:{type}`.
export interface PanelTabSpec {
  title: string;
  icon?: ReactNode;
}

// One open tab of a type and the node its body goes into.
export interface PanelTabNode {
  key: string;
  title: string;
  node: HTMLElement;
}

// One item of the app's "..." menu; the shell draws it and closes the menu after `onSelect`.
export interface MenuEntry {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

// One page of an app: `path` is relative to `/{id}/` ('' is the app root).
export interface PageLink {
  title: string;
  path: string;
}

// One item of the nav section: `path` is as in `PageLink`; `icon` is a nav icon name (default folder).
export interface NavItem {
  title: string;
  path: string;
  icon?: string;
  // A short right-aligned hint (a relative time, a count) and the indent of a tree row.
  meta?: string;
  depth?: number;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export interface BottomBar {
  title: string;
  count?: number;
}

// Where the app is: `/{id}/runs/7?details=1` -> `{ path: 'runs/7', query: { details: '1' } }`.
export interface AppRoute {
  path: string;
  query: Readonly<Record<string, string>>;
}

export interface AppShell extends ShellPort {
  id: string;
  route: AppRoute;
}

// C7: where the app runs; `url` is the host's origin.
export type HostKind = 'cloud' | 'local' | 'desktop';

export interface HostInfo {
  kind: HostKind;
  url: string;
}

export interface ExtensionInfo {
  id: string;
  version: string;
}

// One per host kind: local (the daemon), desktop and cloud. `path` is already checked.
export interface HostAdapter {
  kind: HostKind;
  url: string;
  // The version of the extension this adapter is bound to.
  version: string;
  user: AppUser | null;
  scopes: string[];
  request: (id: string, path: string, init: RequestInit) => Promise<Response>;
}

export interface AppHost {
  id: string;
  extension: ExtensionInfo;
  host: HostInfo;
  user: AppUser | null;
  scopes: string[];
  // A call to the app's own extension api: `api('/echo')` -> `/api/{id}/echo`, the envelope data.
  api: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  // The same call, the Response as it came (status, headers, body), with no throw on an error status.
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
}

// Values kept by the shell per app id and key, so a remount with a new module keeps them.
export interface StateStore {
  has: (key: string) => boolean;
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  subscribe: (key: string, listener: () => void) => () => void;
}

// The region nodes of the frame; an app renders into them through `Region`.
export interface RegionHost {
  node: (name: RegionName) => HTMLElement | null;
  subscribe: (listener: () => void) => () => void;
  popups: PopupHost;
  tabs: PanelTabHost;
}

// The popups of the frame: `Popup` registers itself and gets the body node while it is open.
export interface PopupHost {
  register: (key: string, spec: PopupSpec) => () => void;
  node: (key: string) => HTMLElement | null;
  subscribe: (listener: () => void) => () => void;
}

// The typed tabs of the right panel: `PanelTab` registers its type and gets one node per open tab.
export interface PanelTabHost {
  register: (key: string, spec: PanelTabSpec) => () => void;
  nodes: (key: string) => readonly PanelTabNode[];
  subscribe: (listener: () => void) => () => void;
}

export interface AppContextValue {
  id: string;
  route: AppRoute;
  shell: ShellPort;
  host: HostAdapter;
  store: StateStore;
  regions: RegionHost;
}
