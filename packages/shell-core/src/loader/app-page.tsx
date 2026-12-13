import type {
  AppRoute,
  PreferencesPort,
  RegionHost,
  ShellPort,
  StateStore,
  ViewSource,
} from '@agentage/app';
import { useMemo } from 'react';
import { adapterFor } from '../host/host-adapter.js';
import type { ExtensionRow, Session, ShellDeps } from '../host/host.types.js';
import type { SessionAccess } from '../host/session-access.js';
import { AppRoot, ErrorCard } from './app-root.js';
import { useAppCss, useAppModule } from './loader.js';

interface Props {
  row: ExtensionRow & { app: NonNullable<ExtensionRow['app']> };
  access: SessionAccess;
  view: ViewSource;
  deps: ShellDeps;
  shell: ShellPort;
  route: AppRoute;
  store: StateStore;
  regions: RegionHost;
  prefs?: PreferencesPort;
  onEnd?: () => void;
}

const noAdapter = (session: Session | null) =>
  session?.host
    ? `this shell has no adapter for the host kind ${String(session.host.kind)}`
    : 'the host session could not be read';

// The open app in `main`: import its entry, its css, then the root; an import error is a card.
export const AppPage = ({ row, access, deps, ...rest }: Props) => {
  const loaded = useAppModule(row.app.entry, deps);
  useAppCss(row.id, row.app.css);
  const { id, version } = row;
  const { kind, user, auth } = access;
  // Keyed on the session facts, not the access object: a new adapter restarts the app's api effects.
  const host = useMemo(
    () => adapterFor({ id, version }, { kind, user, auth }, deps.fetch),
    [id, version, kind, user, auth, deps]
  );
  if (!host) return <ErrorCard title={row.app.title} message={noAdapter(access.session)} />;
  if (!loaded) return null;
  if ('error' in loaded && loaded.entry === row.app.entry)
    return <ErrorCard title={row.app.title} message={loaded.error} />;
  if (!('App' in loaded)) return null;
  return (
    <AppRoot
      id={row.id}
      title={row.app.title}
      entry={loaded.entry}
      App={loaded.App}
      host={host}
      {...rest}
    />
  );
};
