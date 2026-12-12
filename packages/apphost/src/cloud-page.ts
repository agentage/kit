import { isKnownPage, ROOT_ROUTE_OWN } from '@agentage/extension/internal';
import { type CloudDiscovery } from './cloud-discovery.js';
import { type CloudInstallation } from './cloud-installation.js';
import { CARRIED_SHELLS } from './shell-package.js';
import { type PageRule, readShell, type Shell } from './shell-routes.js';

// The first path segments the host keeps for itself: never pages of the primary.
const FIRST_SEGMENTS: ReadonlySet<string> = new Set(ROOT_ROUTE_OWN);

export interface Served {
  shell?: Shell;
  refusals: string[];
}

// The site catch-all would take /, /{id} and /shell/*: no host needs both, so the start is refused.
const pagesBeside = (installation: CloudInstallation, name: string): string[] => {
  const site = installation.extensions.find((e) => e.expose?.pages === 'public');
  return site
    ? [
        `shell: installation.json names ${name} and a public pages part (${site.id}); ` +
          'a host has one or the other',
      ]
    : [];
};

// The shell of a host with a `shell` key: the package the program carries, its version as carried.
// A host with no key has no shell (J.4.5 row 7); a key the program cannot serve is refused.
export const servedShell = async (
  installation: CloudInstallation,
  dir: string | undefined
): Promise<Served> => {
  if (!installation.shell) return { refusals: [] };
  const name = installation.shell.package;
  const refusals = pagesBeside(installation, name);
  if (!dir)
    return {
      refusals: [...refusals, `shell: installation.json names ${name}, the program carries none`],
    };
  const shell = await readShell(dir);
  if (shell.package !== name)
    refusals.push(
      `shell: installation.json names ${name}, the program carries ${CARRIED_SHELLS.join(', ')}`
    );
  return refusals.length ? { refusals } : { shell, refusals };
};

// An Accept that names text/html gets the page (the 404 page for an unknown path). Any type (`*/*`,
// no Accept, HEAD from a tool) gets it only at a known page path that names no file; an unknown path
// stays the JSON 404. JSON asked is never a page. The page answers at /{id} of a row whose app
// part is public; on a host with a primary extension also at every name of no row that the host
// does not keep for itself (D3): those paths are pages of the primary row. A row with an
// `agentage.app.pages` list answers its other paths with status 404 and the same page.
export const cloudPageRule = (discovery: Pick<CloudDiscovery, 'current'>): PageRule => ({
  wantsPage: (req) => {
    if (/text\/html/.test(req.headers.accept ?? '')) return true;
    return req.accepts(['html', 'json']) === 'html' && 'known';
  },
  // The row of the path (a first segment that names a row, else the primary) lists its pages in
  // `agentage.app.pages`; with no key every path is a page.
  isPage: (path) => {
    const doc = discovery.current().document;
    const [, first = '', ...rest] = path.split('/');
    const row = doc.extensions.find((e) => e.id === first);
    if (row) return isKnownPage(row.app ?? {}, rest.join('/'));
    return isKnownPage(doc.extensions.find((e) => e.id === doc.primary)?.app ?? {}, path);
  },
  isApp: (id) => {
    const doc = discovery.current().document;
    const row = doc.extensions.find((e) => e.id === id);
    if (row) return row.expose.app === 'public';
    return doc.primary !== undefined && !FIRST_SEGMENTS.has(id);
  },
});
