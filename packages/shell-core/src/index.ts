export type {
  AppEvent,
  AppRow,
  Discovery,
  EventSourceLike,
  ExtensionRow,
  Session,
  SessionUser,
  ShellDeps,
} from './host/host.types.js';
export { createRegionHost, type ShellRegions } from './frame/regions.js';
export { createPopups, SHELL_POPUP, type Popups } from './chrome/popups.js';
export {
  createPanelTabs,
  typedTabId,
  typeKeyOf,
  type PanelTabs,
  type TabStrip,
  type TypedTab,
} from './chrome/panel-tabs.js';
export { AppPage } from './loader/app-page.js';
export { shellVersion } from './version.js';
export { createAppBars, useAppBars, type AppBarsStore } from './chrome/app-bars.js';
export {
  NOTICE_LIFE_MS,
  createNotices,
  unreadOf,
  useNotices,
  type Notices,
} from './notices/notices.js';
export {
  KEPT_FIRST_SEGMENTS,
  navigate,
  pageHref,
  replacePath,
  setTab,
  TAB_KEY,
  useRoute,
  viewOf,
  type Route,
  type RouteHost,
} from './route/router.js';
export { plainClick } from './route/plain-click.js';
export { createPorts, type PortsFactory, initials } from './shell-ports.js';
export { useHostFeeds } from './host/feeds.js';
export { PROVIDER_IDS, type ProviderId, type ProviderLink } from './host/safe-providers.js';
export { returnHere, safePath, safeSignIn } from './host/safe-sign-in.js';
export {
  appUserOf,
  oneReadPerBurst,
  useSessionAccess,
  type SessionAccess,
  type ShellAuth,
} from './host/session-access.js';
export { createView, layoutOf, NARROW, PHONE, platformOf } from './frame/view.js';
export { signOut } from './host/sign-out.js';
export { appRows, type AppExtension } from './host/app-rows.js';
export type { AppNavEntry, AppNavItem } from './host/host.types.js';
export { runAction } from './chrome/run-action.js';
export { DEFAULT_SITE, isLoopback, siteOf } from './host/site.js';
export { readStore, writeStore } from './lib/storage.js';
export {
  createPreferences,
  PreferencesError,
  type PreferencesSnapshot,
  type PreferencesStatus,
  type PreferencesStore,
  type PreferenceUpdate,
} from './host/preferences.js';
export {
  PREFERENCES_TIMEOUT_MS,
  PREFERENCES_URL,
  type PreferenceDocument,
  type StoredPreference,
} from './host/preferences-wire.js';
export {
  enabledMapOf,
  isEnabled,
  managesSwitches,
  SHELL_DOCUMENT,
  visibleRows,
} from './host/enabled-rule.js';
export {
  applyOrder,
  movedIds,
  ORDER_KEY,
  orderMapOf,
  orderOf,
  withOrder,
} from './host/app-order.js';
export { usePreferencesSnapshot, useShellPreferences } from './host/use-shell-preferences.js';
export {
  extensionSwitchesOf,
  preferencesPortOf,
  useAppPreferencePorts,
} from './host/preference-ports.js';
