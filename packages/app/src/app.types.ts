import type { ReactNode } from 'react';
import type { HostInfo, Layout, Platform, ViewSource } from './host.js';

// The contract between an app and the shell that mounts it; the shell fills it, the app reads it.
// The page is the app root (`main`); `lead` sits left of the title, `side` left of the page, `nav`
// in the left panel and `bottom` under the page. Everything an app gives lives while it is open.
export type RegionName = 'lead' | 'side' | 'nav' | 'bottom';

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

// What the shell does for an app. Each set call is safe on every render; the shell clears all of
// them, and closes the app's popup and tabs, when the app closes.
export interface ShellPort {
  notify: (notice: Notice) => void;
  // A page of the app: `navigate('runs/7')` goes to `/{id}/runs/7`.
  navigate: (page: string) => void;
  // The app's pages: the title becomes a menu of them; null removes them.
  setPages: (pages: PageLink[] | null) => void;
  // The page commands: pinned ones are buttons in the header, the rest are in "..."; null hides both.
  setActions: (items: ActionItem[] | null) => void;
  // Opens the app's `<Popup id>`; the open popup of any app or of the shell closes first.
  openPopup: (id: string) => void;
  // Closes the open popup when it is one of this app's.
  closePopup: () => void;
  // Opens a right panel tab of a `<PanelTab type>`; the same type and key focuses the open tab.
  openTab: (type: string, options?: PanelTabOptions) => void;
  // Closes the tab of that type and key; with no key, every tab of that type.
  closeTab: (type: string, key?: string) => void;
  // The user's extension switches: only for an app whose manifest has app.shell ["extensions"].
  extensions?: ExtensionSwitches;
}

// One JSON object per user and extension id, kept by platform on core.
export type PreferenceDocument = Record<string, unknown>;

// The app's own preferences document, as the shell holds it (one read per page).
export interface PreferencesPort {
  // {} when none is stored, or when the shell has no preferences.
  document: () => PreferenceDocument;
  // false until the shell's one read succeeded; save then rejects and writes nothing.
  ready: () => boolean;
  // One PUT of the whole document; on a 412 the update runs again on the stored one, once.
  save: (
    update: (current: PreferenceDocument) => PreferenceDocument
  ) => Promise<PreferenceDocument>;
  subscribe: (listener: () => void) => () => void;
}

// The shell document { enabled: { "<id>": boolean } }: "off for me" hides that id's nav row and app.
export interface ExtensionSwitches {
  // The stored choice; null when none is stored (on).
  get: (id: string) => boolean | null;
  // true or false stores the choice, null removes it; one PUT of the shell document.
  set: (id: string, enabled: boolean | null) => Promise<void>;
  ready: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export type PopupSize = 'sm' | 'md' | 'lg';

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

// One page command; `pinned` shows it as an icon button (label = tooltip), `pressed` makes it a toggle.
// With `href` it is a real link (a middle click, copy address): `onSelect` is then optional.
export interface ActionItem {
  label: string;
  icon?: ReactNode;
  onSelect?: () => void;
  href?: string;
  disabled?: boolean;
  pinned?: boolean;
  pressed?: boolean;
}

// One page of an app: `path` is relative to `/{id}/` ('' is the app root).
export interface PageLink {
  title: string;
  path: string;
}

// What a mounted `Region` tells the shell: the bottom region names its bar.
export interface RegionInfo {
  title?: string;
  count?: number;
}

// Where the app is: `/{id}/runs/7?tab=details` -> `{ path: 'runs/7', query: { tab: 'details' } }`.
export interface AppRoute {
  path: string;
  query: Readonly<Record<string, string>>;
}

export interface AppShell extends ShellPort {
  id: string;
  route: AppRoute;
}

export interface ExtensionInfo {
  id: string;
  version: string;
}

// The shell's seam to one host for one app (local or cloud; hybrid uses local). `path` is checked.
export interface HostAdapter extends HostInfo {
  // The version of the extension this adapter is bound to.
  version: string;
  user: AppUser | null;
  scopes: string[];
  // A 401 answer makes the shell read the session again before the app gets the Response.
  request: (id: string, path: string, init: RequestInit) => Promise<Response>;
  signIn: () => void;
  signOut: () => Promise<void>;
}

export interface AppHost {
  id: string;
  extension: ExtensionInfo;
  host: HostInfo;
  platform: Platform;
  // Live: the component renders again when the window crosses 1100 px or 760 px.
  layout: Layout;
  user: AppUser | null;
  // A hint only: a cloud host sends none ([]), so call the api and let it decide.
  scopes: string[];
  // Signed out: the host's sign-in page, back to this page. Signed in: the shell reads the session.
  signIn: () => void;
  // Ends the session where the host has a sign-out (none on a local host); then the sign-in screen.
  signOut: () => Promise<void>;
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

// The region nodes of the frame; an app renders into them through `Region`, which registers itself.
export interface RegionHost {
  node: (name: RegionName) => HTMLElement | null;
  register: (name: RegionName, info: RegionInfo) => () => void;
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
  view: ViewSource;
  store: StateStore;
  regions: RegionHost;
  // Absent in an older shell: useAppPreferences then gives {} and is not ready.
  prefs?: PreferencesPort;
}
