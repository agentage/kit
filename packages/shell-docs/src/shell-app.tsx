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
import { useEffect, useState } from 'react';
import { DocsFrame } from './frame/docs-frame.js';

// The docs shell: the open app in the frame; the app host feeds give the rows and the session.
export const ShellApp = ({ deps }: { deps: ShellDeps; version: string }) => {
  const [regions] = useState(createRegionHost);
  const [store] = useState(createStateStore);
  const [notices] = useState(() => createNotices());
  const [bars] = useState(createAppBars);
  const [shellFor] = useState(() => createPorts(notices, bars));
  const { discovery, session } = useHostFeeds(deps);
  const route = useRoute();
  const rows = appRows(discovery);
  const row = rows.find((r) => r.id === route.id);
  const first = rows[0];
  const toFirst = !!first && !route.id && !!discovery;
  useEffect(() => {
    if (toFirst) replacePath(`/${first.id}${location.search}`);
  }, [toFirst, first?.id]);

  return (
    <DocsFrame regionRef={regions.ref}>
      {row && session && (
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
      )}
    </DocsFrame>
  );
};
