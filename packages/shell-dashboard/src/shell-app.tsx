import { createStateStore, type ViewSource } from '@agentage/app';
import {
  AppPage,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  initials,
  navigate,
  replacePath,
  setTab,
  useAppBars,
  useHostFeeds,
  useRoute,
  useSessionAccess,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Frame } from './frame/frame.js';
import type { ShellExtras } from './frame/frame.types.js';
import { Toasts } from './notices/notice-list.js';
import { pageItems } from './route/page-items.js';
import { appRows, navRowsOf } from './route/nav-rows.js';
import { NoExtensions, NotFound, Removed } from './route/pages.js';
import { SignInScreen } from './frame/sign-in-screen.js';

// The shell: discovery and session from the daemon, the route, the open app with its context.
export const ShellApp = ({
  deps,
  version,
  view,
  extras,
}: {
  deps: ShellDeps;
  version: string;
  view: ViewSource;
  extras?: ShellExtras;
}) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  const [notices] = useState(createNotices);
  const [bars] = useState(createAppBars);
  const [shellFor] = useState(() => createPorts(notices, bars, undefined, regions));
  const { discovery, session, seen, reloadSession } = useHostFeeds(deps);
  const route = useRoute();
  const rows = appRows(discovery);
  const row = rows.find((r) => r.id === route.id);
  const own = useAppBars(bars, row?.id ?? '');
  const signed = useSessionAccess(deps, session, reloadSession);
  const { label, signIn, signOut: out } = signed;
  const bottom = useSyncExternalStore(regions.subscribe, () => regions.info('bottom'));

  const first = rows[0];
  const access = signed.state;
  const toFirst = !!first && !route.id && !!discovery && access === 'in';
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

  const removed = !row && discovery && seen[route.id];
  const welcome = !route.id && !!discovery && !rows.length;
  const title =
    access === 'out'
      ? 'Sign in'
      : (row?.app.title ??
        (route.id ? (removed ? removed : 'Not found') : welcome ? 'Welcome' : 'Home'));
  let page = null;
  // `/` opens the first row (lowest order) at once; a row the user may not use answers inside its own app.
  // The app waits for the session: its adapter follows the host kind.
  if (access === 'out')
    page = (
      <SignInScreen
        href={signIn}
        kind={signed.kind}
        failed={!session?.host}
        origin={location.origin}
      />
    );
  else if (row && session)
    page = (
      <AppPage
        key={row.id}
        row={row}
        access={signed}
        view={view}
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
  else if (route.id) page = <NotFound path={location.pathname} />;
  else page = rows.length ? null : <NoExtensions />;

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
          ...(signIn && { signIn }),
          ...(out && { onSignOut: () => void signed.auth.signOut() }),
        }}
        apps={rows.map((r) => ({ id: r.id, version: r.version }))}
        version={version}
        title={title}
        pages={access === 'in' ? pageItems(route.id, route.page, own.pages) : []}
        actions={access === 'in' ? own.actions : null}
        bottom={row && access === 'in' ? bottom : undefined}
        tab={route.tab}
        setTab={setTab}
        extras={extras}
        hostKind={signed.kind}
        view={view}
        regionRef={regions.ref}
        slots={regions}
        onNavigate={navigate}
      >
        {page}
      </Frame>
    </Toasts>
  );
};
