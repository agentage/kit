import { createStateStore, type ViewSource } from '@agentage/app';
import {
  AppPage,
  applyOrder,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  enabledMapOf,
  initials,
  managesSwitches,
  navigate,
  replacePath,
  setTab,
  useAppPreferencePorts,
  SHELL_DOCUMENT,
  useAppBars,
  useHostFeeds,
  usePreferencesSnapshot,
  useRoute,
  useSessionAccess,
  useShellPreferences,
  visibleRows,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Frame } from './frame/frame.js';
import type { ShellExtras } from './frame/frame.types.js';
import { Toasts } from './notices/notice-list.js';
import { pageItems } from './route/page-items.js';
import { appRows, navRowsOf } from './route/nav-rows.js';
import { NoAnswer, NoExtensions, NotFound, Removed, SwitchedOff } from './route/pages.js';
import { SignedOutPage } from './shell-page/signed-out-page.js';
import { sessionKindOf } from './frame/host-state.js';
import { hostNameOf } from './frame/host-title.js';
import { useAppOrder } from './route/use-app-order.js';
import { useStuck } from './route/use-stuck.js';

const ORDER_NOT_SAVED = { text: 'The app order was not saved', kind: 'error' } as const;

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
  const { label, signOut: out } = signed;
  const bottom = useSyncExternalStore(regions.subscribe, () => regions.info('bottom'));
  // The rows the user did not switch off; until the one read settles, no row and no app shows.
  const prefStore = useShellPreferences(deps, signed);
  const prefs = usePreferencesSnapshot(prefStore);
  const ports = useAppPreferencePorts(prefStore, row, row && shellFor(row.id));
  const held = prefs.status === 'pending';
  const manager = rows.find(managesSwitches);
  // With no manager installed there is no way back in this shell: the choices then hide nothing.
  const choices = manager ? enabledMapOf(prefs.docs.get(SHELL_DOCUMENT)?.data) : {};
  const [unsaved] = useState(() => () => notices.push('shell', ORDER_NOT_SAVED));
  const order = useAppOrder(prefStore, prefs, discovery?.host ?? location.host, unsaved);
  // The user's order applies to the apps group only, and the first row is the first after it.
  const visible = visibleRows(rows, choices);
  const shown = applyOrder(visible, order.ids);
  const reordered = shown.some((r, i) => r !== visible[i]);
  const off = !!row && !shown.includes(row);

  const first = shown[0];
  const access = signed.state;
  const toFirst = !!first && !route.id && !!discovery && access === 'in' && !held;
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

  const removed = !row && discovery && seen[route.id];
  const welcome = !route.id && !!discovery && !rows.length;
  const stuck = useStuck(!discovery || access === 'pending' || held);
  const title = stuck
    ? 'No answer'
    : (row?.app.title ??
      (route.id ? (removed ? removed : 'Not found') : welcome ? 'Welcome' : 'Home'));
  let page = null;
  // `/` opens the first row (lowest order) at once; a row the user may not use answers inside its own app.
  // The app waits for the session: its adapter follows the host kind.
  if (stuck) page = <NoAnswer />;
  else if (row && (held || off))
    page = held ? null : <SwitchedOff title={row.app.title} manager={manager} />;
  else if (row && session)
    page = (
      <AppPage
        key={row.id}
        row={row}
        access={signed}
        view={view}
        deps={deps}
        shell={ports.shell ?? shellFor(row.id)}
        prefs={ports.prefs}
        route={route.app}
        store={store}
        regions={regions}
        onEnd={() => shellFor.clear(row.id)}
      />
    );
  else if (row || !discovery || held || access === 'pending') page = null;
  else if (removed) page = <Removed title={removed} apps={shown} manager={manager} />;
  else if (route.id) page = <NotFound path={location.pathname} apps={shown} />;
  else page = rows.length ? null : <NoExtensions />;

  if (access === 'out')
    return (
      <Toasts notices={notices}>
        <SignedOutPage {...{ access: signed, discovery, view, regions, extras }} />
      </Toasts>
    );
  return (
    <Toasts notices={notices}>
      <Frame
        access={access === 'in' && held ? 'pending' : access}
        bare={welcome}
        shellPage={access === 'in' && welcome ? 'welcome' : undefined}
        rows={
          access === 'in' && !held
            ? navRowsOf(shown, { id: route.id, page: route.page, pages: own.pages }, extras?.states)
            : []
        }
        order={{ reordered, set: order.set }}
        account={{
          label,
          initials: initials(label),
          session: label ? sessionKindOf(signed.kind) : null,
          pending: !session,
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
        hostTitle={hostNameOf(discovery, signed, location.href)}
        view={view}
        regionRef={regions.ref}
        slots={regions}
        onNavigate={navigate}
        notify={(n) => notices.push('shell', n)}
      >
        {page}
      </Frame>
    </Toasts>
  );
};
