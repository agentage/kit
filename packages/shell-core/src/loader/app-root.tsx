import {
  AppBoundary,
  AppContext,
  type AppContextValue,
  type AppRoute,
  type HostAdapter,
  type PreferencesPort,
  type RegionHost,
  type ShellPort,
  type StateStore,
  type ViewSource,
} from '@agentage/app';
import { useEffect, useMemo, useRef, type ComponentType } from 'react';

interface Props {
  id: string;
  title: string;
  entry: string;
  App: ComponentType;
  host: HostAdapter;
  view: ViewSource;
  shell: ShellPort;
  route: AppRoute;
  store: StateStore;
  regions: RegionHost;
  prefs?: PreferencesPort;
  // Runs when this build of the app leaves (close, another app, a new build, a crash).
  onEnd?: () => void;
}

export const ErrorCard = ({ title, message }: { title: string; message: string }) => (
  <div role="alert" className="card-err" data-error-card={title}>
    <strong>{title} failed.</strong> {message}
    <button type="button" className="card-retry" onClick={() => location.reload()}>
      Reload
    </button>
  </div>
);

// Inside the boundary: it ends with the app tree, so a crash or a new build clears too.
const Lifetime = ({ onEnd }: { onEnd?: () => void }) => {
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });
  useEffect(() => () => latest.current?.(), []);
  return null;
};

// A new entry remounts the root (boundary keyed by the build); the shared store keeps state(key).
export const AppRoot = ({
  id,
  title,
  entry,
  App,
  host,
  view,
  shell,
  route,
  store,
  regions,
  prefs,
  onEnd,
}: Props) => {
  const value = useMemo<AppContextValue>(
    () => ({ id, route, host, view, shell, store, regions, ...(prefs && { prefs }) }),
    [id, route, host, view, shell, store, regions, prefs]
  );
  return (
    <AppContext.Provider value={value}>
      <AppBoundary
        key={entry}
        name={id}
        fallback={(e) => <ErrorCard title={title} message={e.message} />}
      >
        <div className="approot" data-app={id} data-entry={entry}>
          <App />
        </div>
        <Lifetime onEnd={onEnd} />
      </AppBoundary>
    </AppContext.Provider>
  );
};
