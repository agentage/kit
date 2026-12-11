import { createStateStore } from '@agentage/app';
import {
  AppPage,
  appRows,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  navigate,
  replacePath,
  safePath,
  safeSignIn,
  signOut,
  useAppBars,
  useHostFeeds,
  useRoute,
  pageHref,
  viewOf,
  type Session,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DocsFrame } from './frame/docs-frame.js';
import { Account } from './frame/account.js';
import { AppSwitcher } from './frame/app-switcher.js';
import { NavList } from './frame/nav-list.js';
import { SectionLinks } from './frame/section-links.js';
import { TopBar } from './frame/top-bar.js';
import { Toasts } from './notices/toasts.js';
import { NoExtensions, NotFound, Removed } from './route/pages.js';
import { setQuery } from './route/search.js';
import { activeTab } from './route/tabs.js';

const accountOf = (session: Session | null, deps: ShellDeps, reload: () => void) => {
  const user = session?.user ?? null;
  const label = user ? (user.name ?? user.email ?? user.id) : null;
  const out = user ? safePath(session?.signOut, location.origin) : undefined;
  return {
    label,
    pending: !session,
    signIn: user ? undefined : safeSignIn(session?.signIn, location.origin),
    onSignOut: out ? () => signOut(deps, out, reload) : undefined,
  };
};

// The docs shell: a top bar with section links, actions and search, then the open app in the frame.
export const ShellApp = ({ deps }: { deps: ShellDeps }) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  const [notices] = useState(() => createNotices());
  const [bars] = useState(createAppBars);
  const { discovery, session, seen, reloadSession } = useHostFeeds(deps);
  // The ids of the rows and the primary (D5) turn the raw path into the route of the host.
  const host = useMemo(
    () => discovery && { ids: discovery.extensions.map((e) => e.id), primary: discovery.primary },
    [discovery]
  );
  // The identity of the route stays while the raw route and the host stand: a new object on every
  // render would restart every effect of the app that reads the shell (a maximum update loop on a
  // host with a primary row).
  const raw = useRoute();
  const route = useMemo(() => viewOf(raw, host ?? undefined), [raw, host]);
  const rows = appRows(discovery);
  const row = rows.find((r) => r.id === route.id);
  const own = useAppBars(bars, row?.id ?? '');
  const first = rows[0];
  // `/` is the page of the primary row on a host that names one (D5): no redirect there.
  const toFirst = !!first && !route.id && !!discovery && !discovery.primary;
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);
  // The app of the primary row navigates bare (D5): `/page`, `/` on its home. The ports stay one
  // per app id while the host changes: the shell rebinds the host the ports read.
  const [shellFor] = useState(() => createPorts(notices, bars, () => host ?? undefined, regions));
  useEffect(() => {
    shellFor.setHost(() => host ?? undefined);
  }, [host, shellFor]);

  const bare = !!row?.primary;
  const removed = !row && discovery && Object.hasOwn(seen, route.id) ? seen[route.id] : undefined;
  let page: ReactNode = null;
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

  const query = route.app.query['q'] ?? '';
  const groups = row ? own.nav : null;
  const switchRows = rows.map((r) => ({ id: r.id, title: r.app.title }));
  // The href of a page of the open app (D5): bare on the primary row where the host serves it.
  const hrefOfPage = (page: string) => pageHref(row?.id ?? route.id, page, host ?? undefined);
  const top = ({ menu, actions }: { menu: ReactNode; actions: ReactNode }) => (
    <TopBar
      title={row?.app.title ?? null}
      home={row ? (bare ? '/' : `/${row.id}`) : first ? `/${first.id}` : '/'}
      sections={
        <SectionLinks
          href={hrefOfPage}
          links={row ? own.pages : []}
          active={activeTab(own.pages, route.page)}
          onOpen={(path) => navigate(hrefOfPage(path))}
        />
      }
      actions={actions}
      menu={menu}
      query={query}
      account={<Account {...accountOf(session, deps, reloadSession)} />}
      onQuery={setQuery}
    />
  );
  return (
    <Toasts notices={notices}>
      <DocsFrame
        top={top}
        switcher={
          <AppSwitcher rows={switchRows} current={route.id} onOpen={(id) => navigate(`/${id}`)} />
        }
        list={
          row &&
          groups && (
            <NavList
              href={hrefOfPage}
              groups={groups}
              page={route.page}
              query={query}
              onNavigate={navigate}
            />
          )
        }
        navEmpty={rows.length < 2 && !groups?.length}
        pageKey={`${route.id}/${route.page}`}
        regionRef={regions.ref}
      >
        {page}
      </DocsFrame>
    </Toasts>
  );
};
