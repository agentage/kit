import { createStateStore } from '@agentage/app';
import {
  AppPage,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  initials,
  navigate,
  replacePath,
  safePath,
  safeSignIn,
  setTab,
  signOut,
  unreadOf,
  useAppBars,
  useHostFeeds,
  useNotices,
  useRoute,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Frame } from './frame/frame.js';
import type { Account, ShellExtras } from './frame/frame.types.js';
import { InboxBody, Toasts } from './notices/notice-list.js';
import { pageItems } from './route/page-items.js';
import { appRows, navRowsOf, type AppExtension } from './route/nav-rows.js';
import { NoExtensions, NotFound, NotInstalled, Removed } from './route/pages.js';
import { SHELL_LINKS } from './route/shell-links.js';
import { SignInScreen } from './frame/sign-in-screen.js';

// The account extension's routes; with no `account` app the menu items stay hidden.
const accountLinks = (rows: AppExtension[]): Account['links'] =>
  rows.some((r) => r.id === 'account')
    ? { settings: '/account/settings', tokens: '/account/tokens', signOut: '/account/sign-out' }
    : undefined;

// The shell: discovery and session from the daemon, the route, the open app with its context.
export const ShellApp = ({
  deps,
  version,
  extras,
}: {
  deps: ShellDeps;
  version: string;
  extras?: ShellExtras;
}) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  // Seeded before the toast bridge subscribes: the inbox has them, no toast fires.
  const [notices] = useState(() => {
    const n = createNotices();
    extras?.notices?.forEach(({ app, ...notice }) => n.push(app, notice));
    return n;
  });
  const [bars] = useState(createAppBars);
  const [shellFor] = useState(() => createPorts(notices, bars, undefined, regions));
  const list = useNotices(notices);
  const { discovery, session, seen, reloadSession } = useHostFeeds(deps);
  const route = useRoute();
  const rows = appRows(discovery);
  const row = rows.find((r) => r.id === route.id);
  const own = useAppBars(bars, row?.id ?? '');
  const user = session?.user ?? null;
  const label = user ? (user.name ?? user.email ?? user.id) : null;
  const signIn = user ? undefined : safeSignIn(session?.signIn, location.origin);
  const out = user ? safePath(session?.signOut, location.origin) : undefined;
  const inboxOpen = route.tab === 'inbox';
  const bottom = useSyncExternalStore(regions.subscribe, () => regions.info('bottom'));
  useEffect(() => {
    if (inboxOpen) notices.markAllRead();
  }, [inboxOpen, notices]);

  const first = rows[0];
  const access = !session ? 'pending' : user ? 'in' : 'out';
  const toFirst = !!first && !route.id && !!discovery && access === 'in';
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

  const removed = !row && discovery && seen[route.id];
  const link = SHELL_LINKS[route.id];
  const welcome = !route.id && !!discovery && !rows.length;
  const title =
    access === 'out'
      ? 'Sign in'
      : (row?.app.title ??
        (route.id ? (removed ? removed : (link ?? 'Not found')) : welcome ? 'Welcome' : 'Home'));
  let page = null;
  // `/` opens the first row (lowest order) at once; a row the user may not use answers inside its own app.
  // The app waits for the session: its adapter follows the host kind.
  if (access === 'out')
    page = (
      <SignInScreen href={signIn} kind={session?.host?.kind ?? null} origin={location.origin} />
    );
  else if (row && session)
    page = (
      <AppPage
        key={row.id}
        row={row}
        session={session}
        deps={deps}
        shell={shellFor(row.id)}
        route={route.app}
        store={store}
        regions={regions}
        onEnd={() => shellFor.clear(row.id)}
      />
    );
  else if (row || !discovery || access === 'pending') page = null;
  else if (removed) page = <Removed title={removed} />;
  else if (link) page = <NotInstalled id={route.id} label={link} />;
  else if (route.id) page = <NotFound path={location.pathname} />;
  else page = rows.length ? null : <NoExtensions onNavigate={navigate} />;

  return (
    <Toasts notices={notices}>
      <Frame
        access={access}
        bare={access === 'out' || welcome}
        shellPage={
          access === 'out' ? 'sign in' : access === 'in' && welcome ? 'welcome' : undefined
        }
        rows={
          access === 'in'
            ? navRowsOf(rows, { id: route.id, page: route.page, pages: own.pages }, extras?.states)
            : []
        }
        account={{
          label,
          initials: initials(label),
          pending: !session,
          links: accountLinks(rows),
          ...(signIn && { signIn }),
          ...(out && { onSignOut: () => signOut(deps, out, reloadSession) }),
        }}
        apps={rows.map((r) => ({ id: r.id, version: r.version }))}
        version={version}
        title={title}
        pages={access === 'in' ? pageItems(route.id, route.page, own.pages) : []}
        actions={access === 'in' ? own.actions : null}
        bottom={row && access === 'in' ? bottom : undefined}
        unread={unreadOf(list)}
        tab={route.tab}
        setTab={setTab}
        extras={extras}
        hostKind={session?.host?.kind}
        regionRef={regions.ref}
        slots={regions}
        onNavigate={navigate}
        inbox={<InboxBody notices={notices} />}
        reviewPort={row && access === 'in' ? shellFor(row.id) : null}
      >
        {page}
      </Frame>
    </Toasts>
  );
};
