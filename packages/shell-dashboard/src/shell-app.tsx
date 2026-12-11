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
  setAside,
  signOut,
  unreadOf,
  useAppBars,
  useHostFeeds,
  useNotices,
  useRoute,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useState } from 'react';
import { Frame } from './frame/frame.js';
import type { Account, ShellExtras } from './frame/frame.types.js';
import { InboxBody, Toasts } from './notices/notice-list.js';
import { navSectionView } from './route/nav-section.js';
import { pageItems } from './route/page-items.js';
import { appRows, navRowsOf, type AppExtension } from './route/nav-rows.js';
import { NoExtensions, NotFound, Removed } from './route/pages.js';
import { ReviewBar } from './frame/review-bar.js';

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
  const inboxOpen = route.aside === 'inbox';
  useEffect(() => {
    if (inboxOpen) notices.markAllRead();
  }, [inboxOpen, notices]);

  const first = rows[0];
  const toFirst = !!first && !route.id && !!discovery;
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

  const removed = !row && discovery && seen[route.id];
  const title = row?.app.title ?? (route.id ? (removed ? removed : 'Not found') : 'Home');
  let page = null;
  // `/` opens the first row (lowest order) at once; a row the user may not use answers inside its own app.
  // The app waits for the session: its adapter follows the host kind.
  if (row && session)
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
      />
    );
  else if (row || !discovery) page = null;
  else if (removed) page = <Removed title={removed} />;
  else if (route.id) page = <NotFound path={location.pathname} />;
  else page = rows.length ? null : <NoExtensions />;

  return (
    <Toasts notices={notices}>
      <Frame
        rows={navRowsOf(rows, route.id, extras?.states)}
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
        pages={pageItems(route.id, route.page, own.pages)}
        menu={own.menu}
        section={row ? navSectionView(route.id, route.page, own.section) : null}
        bottom={row ? own.bottom : null}
        unread={unreadOf(list)}
        asideKey={route.aside}
        onAside={setAside}
        extras={extras}
        hostKind={session?.host?.kind}
        regionRef={regions.ref}
        slots={regions}
        onNavigate={navigate}
        onDetails={row ? () => setAside('details') : undefined}
      >
        {page}
        {inboxOpen && <InboxBody regions={regions} notices={notices} />}
        {extras?.demo && <ReviewBar port={row ? shellFor(row.id) : null} />}
      </Frame>
    </Toasts>
  );
};
