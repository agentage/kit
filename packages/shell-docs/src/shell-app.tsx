import { createStateStore } from '@agentage/app';
import {
  AppPage,
  appRows,
  createAppBars,
  createNotices,
  createPorts,
  createRegionHost,
  replacePath,
  useHostFeeds,
  useRoute,
  type ShellDeps,
} from '@agentage/shell-core';
import { useEffect, useState, type ReactNode } from 'react';
import { DocsFrame } from './frame/docs-frame.js';
import { Toasts } from './notices/toasts.js';
import { NoExtensions, NotFound, Removed } from './route/pages.js';

// The docs shell: the open app in the frame; the app host feeds give the rows and the session.
export const ShellApp = ({ deps }: { deps: ShellDeps }) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  const [notices] = useState(() => createNotices());
  const [bars] = useState(createAppBars);
  const [shellFor] = useState(() => createPorts(notices, bars));
  const { discovery, session, seen } = useHostFeeds(deps);
  const route = useRoute();
  const rows = appRows(discovery);
  const row = rows.find((r) => r.id === route.id);
  const first = rows[0];
  const toFirst = !!first && !route.id && !!discovery;
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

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

  return (
    <Toasts notices={notices}>
      <DocsFrame regionRef={regions.ref}>{page}</DocsFrame>
    </Toasts>
  );
};
