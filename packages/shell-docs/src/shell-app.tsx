import { createStateStore, type ViewSource } from '@agentage/app';
import {
  AppPage,
  appRows,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  navigate,
  replacePath,
  siteOf,
  useAppBars,
  useHostFeeds,
  useRoute,
  useSessionAccess,
  pageHref,
  viewOf,
  type SessionAccess,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DocsNav } from './frame/docs-nav.js';
import { DocsFrame } from './frame/docs-frame.js';
import { Account } from './frame/account.js';
import { AppSwitcher } from './frame/app-switcher.js';
import { DocsActions } from './frame/docs-actions.js';
import { DrawerLinks } from './frame/drawer-links.js';
import { SectionLinks } from './frame/section-links.js';
import { TopBar } from './frame/top-bar.js';
import { Toasts } from './notices/toasts.js';
import { NoExtensions, NotFound, Removed } from './route/pages.js';
import { declaredPaths, sectionsOf } from './route/nav.js';
import { setQuery } from './route/search.js';
import { activeTab, trim } from './route/tabs.js';

const accountOf = ({ label, state, signIn, signOut, auth }: SessionAccess) => ({
  label,
  pending: state === 'pending',
  signIn,
  onSignOut: signOut ? () => void auth.signOut() : undefined,
});

// The docs shell: a top bar with section links, actions and search, then the open app in the frame.
export const ShellApp = ({ deps, view }: { deps: ShellDeps; view: ViewSource }) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  const [notices] = useState(() => createNotices());
  const [bars] = useState(createAppBars);
  const { discovery, session, seen, reloadSession } = useHostFeeds(deps);
  const access = useSessionAccess(deps, session, reloadSession);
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
  // The primary app that declares its pages (the manifest nav) answers not-found for any other path; the root always opens.
  const unknown =
    !!row?.primary &&
    !!row.app.nav?.length &&
    trim(route.page) !== '' &&
    !declaredPaths(row.app.nav).has(trim(route.page));
  let page: ReactNode = null;
  if (row && session && !unknown)
    page = (
      <AppPage
        key={row.id}
        row={row}
        access={access}
        view={view}
        deps={deps}
        shell={shellFor(row.id)}
        route={route.app}
        store={store}
        regions={regions}
        onEnd={() => shellFor.clear(row.id)}
      />
    );
  else if (unknown) page = <NotFound path={location.pathname} />;
  else if (row || !discovery) page = null;
  else if (removed) page = <Removed title={removed} />;
  else if (route.id) page = <NotFound path={location.pathname} />;
  else page = rows.length ? null : <NoExtensions />;

  const query = route.app.query['q'] ?? '';
  const nav = useSyncExternalStore(regions.subscribe, () => !!regions.info('nav'));
  const switchRows = rows.map((r) => ({ id: r.id, title: r.app.title }));
  // The href of a page of the open app (D5): bare on the primary row where the host serves it.
  const hrefOfPage = (page: string) => pageHref(row?.id ?? route.id, page, host ?? undefined);
  const top = ({ menu }: { menu: ReactNode }) => (
    <TopBar
      title={row?.app.title ?? null}
      site={siteOf(discovery)}
      onHome={() => navigate(row ? (bare ? '/' : `/${row.id}`) : '/')}
      home={row ? (bare ? '/' : `/${row.id}`) : first ? `/${first.id}` : '/'}
      sections={
        <SectionLinks
          href={hrefOfPage}
          links={row ? own.pages : []}
          active={activeTab(own.pages, route.page)}
          onOpen={(path) => navigate(hrefOfPage(path))}
        />
      }
      actions={<DocsActions items={(row && own.actions) || []} />}
      menu={menu}
      query={query}
      account={<Account {...accountOf(access)} />}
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
        groups={
          row?.app.nav?.length ? (
            <DocsNav
              key={row.id}
              href={hrefOfPage}
              groups={sectionsOf(row.app.nav)}
              page={unknown ? null : route.page}
              query={query}
              storeKey={`ag.docs.nav.${row.id}`}
              onNavigate={navigate}
            />
          ) : null
        }
        links={<DrawerLinks items={(row && own.actions) || []} />}
        navEmpty={rows.length < 2 && !nav && !row?.app.nav?.length}
        pageKey={`${route.id}/${route.page}`}
        regionRef={regions.ref}
      >
        {page}
      </DocsFrame>
    </Toasts>
  );
};
