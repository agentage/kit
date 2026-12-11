import type { ShellPort } from '@agentage/app';
import type { AppBarsStore } from './chrome/app-bars.js';
import type { ShellRegions } from './frame/regions.js';
import type { Notices } from './notices/notices.js';
import { navigate, pageHref, setAside, type RouteHost } from './route/router.js';

export interface PortsFactory {
  // One stable port per app id, so an app's context does not change on a shell render.
  (id: string): ShellPort;
  // Rebinds the host the bare navigation of the primary row reads (D5): the ports stay stable
  // while the ids and the primary of the host change.
  setHost(host: () => RouteHost | undefined): void;
}

// The app of the primary extension (D5) navigates bare: `navigate(page)` goes to `/${page}`,
// `/` on ''. The href is bare only where the host serves it bare; every other page of that row,
// and every page of another row, keeps the row form.
// `frame` gives popups and typed tabs; a shell without them ignores those calls.
export const createPorts = (
  notices: Notices,
  bars: AppBarsStore,
  host: () => RouteHost | undefined = () => undefined,
  frame?: Pick<ShellRegions, 'popups' | 'tabs'>
): PortsFactory => {
  const ports = new Map<string, ShellPort>();
  const latest = { host };
  const factory = ((id: string): ShellPort => {
    const known = ports.get(id);
    if (known) return known;
    const port: ShellPort = {
      notify: (n) => notices.push(id, n),
      openAside: (key) => setAside(key),
      closeAside: () => setAside(null),
      navigate: (page) => navigate(pageHref(id, page, latest.host())),
      setPages: (pages) => bars.setPages(id, pages),
      setMenu: (items) => bars.setMenu(id, items),
      setNavSection: (section) => bars.setSection(id, section),
      setNav: (groups) => bars.setNav(id, groups),
      setBottomBar: (bar) => bars.setBottom(id, bar),
      openPopup: (popup) => frame?.popups.open(`${id}:${popup}`),
      closePopup: () => {
        const open = frame?.popups.current();
        if (open?.startsWith(`${id}:`)) frame?.popups.close(open);
      },
      openTab: (type, options) => frame?.tabs.openTab(id, type, options),
      closeTab: (type, key) => frame?.tabs.closeTab(id, type, key),
    };
    ports.set(id, port);
    return port;
  }) as PortsFactory;
  factory.setHost = (next) => {
    latest.host = next;
  };
  return factory;
};

// "Alex Doe" -> AD, "lab@example.test" -> LA; "?" signed out.
export const initials = (label: string | null): string => {
  if (!label) return '?';
  const words = label
    .replace(/@.*/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  const two = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '?').slice(0, 2);
  return two.toUpperCase();
};
