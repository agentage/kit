// The daemon's shell contract (S1.2 sheet, platform P3): discovery, session and the change feed.
export type AppNavItem = { title: string; path: string; icon?: string };
// A flat item, or a group of items (the docs shell draws groups with a chevron).
export type AppNavEntry = AppNavItem | { title: string; items: AppNavItem[] };

export interface AppRow {
  title: string;
  icon?: string;
  order?: number;
  // Items under the app row in the Apps list: a page path of the app, a title, a nav icon name.
  nav?: AppNavEntry[];
  // Pages that have no nav row (paths with a leading /, a final /* allows all below). With the key, any other path is not found.
  pages?: string[];
  // Listed in the first group of the left panel, above Apps.
  pinned?: boolean;
  // The app's settings page: an entry under Extensions in the settings dialog.
  settings?: { title?: string; path: string };
  // The shell apis this app may use beyond its own (manifest `app.shell`).
  shell?: 'extensions'[];
  // `/app/{id}/app-<hash>.js`, immutable; a new build gives a new name.
  entry: string;
  css?: string;
}

export interface ExtensionRow {
  id: string;
  version: string;
  // The look of the extension itself, with or without an app part.
  icon?: string;
  color?: string;
  app?: AppRow;
}

// GET /.well-known/agentage-host.json
export interface Discovery {
  host: string;
  // `local` on the daemon (its host is always `local`), `cloud` on an app host; older programs may omit it.
  kind?: string;
  shell?: { package: string; version: string };
  // The primary extension of the host (D5): its pages are at / and /<page>. Absent on a host
  // that names none, and in a document of an older program.
  primary?: string;
  // The origin of the main site that the brand links to; the shell falls back to https://agentage.io.
  site?: string;
  extensions: ExtensionRow[];
}

export interface SessionUser {
  id: string;
  email?: string;
  name?: string;
  // The user's own auth role on a cloud host (apphost 0.15+); an older host and the daemon send none.
  role?: string;
}

// GET /shell/session: the user the daemon's children run as, never a token.
export interface Session {
  user: SessionUser | null;
  // The program sends { kind } on each kind; null: the session read failed.
  host: { kind: string } | null;
  // Signed out: a cloud app host's auth sign-in page (back to this page), or the daemon's `/shell/sign-in`.
  signIn?: string | null;
  // Signed in on a cloud app host: the path to POST to end the session. The daemon never sends it.
  signOut?: string | null;
  // Signed in on a cloud app host: the path of the preferences api. An older program sends none.
  preferences?: string;
  // An admin on a cloud app host that names its siblings: the host names to switch between.
  hosts?: string[];
  // Signed out on a cloud app host that names them: auth's link per sign-in provider.
  providers?: { id: string; href: string }[];
}

// GET /shell/events (SSE): `extensions` and `session` say "fetch again"; `app` names the new build.
export interface AppEvent {
  id: string;
  entry: string;
  css?: string;
}

export interface EventSourceLike {
  // 0 connecting, 1 open, 2 closed (the browser gave up).
  readonly readyState: number;
  addEventListener: (type: string, fn: (e: MessageEvent<string>) => void) => void;
  close: () => void;
}

// What the shell takes from the browser; tests pass fakes.
export interface ShellDeps {
  fetch: typeof fetch;
  events: (url: string) => EventSourceLike;
  importModule: (url: string) => Promise<{ default?: unknown }>;
  // The pause between session reads; tests pass one that does not wait.
  wait?: (ms: number) => Promise<void>;
}
