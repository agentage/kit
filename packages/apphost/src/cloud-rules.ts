import { RESERVED_EXTENSION_IDS, ROOT_ROUTE_OWN } from '@agentage/extension/internal';
import { type z } from 'zod';
import {
  ADMIN_ROLE,
  type CloudInstallation,
  CloudInstallationSchema,
  PREFERENCES_PATH,
  type CloudRow,
} from './cloud-installation.js';

// The rules of C2 one file can break alone (app host repo scripts/lib/installation.mjs, ported).
interface Refusal {
  path: string;
  message: string;
}

// The router is a service of every stack; the other names no manifest may take.
const RESERVED = new Set(['router', ...RESERVED_EXTENSION_IDS]);

// The first path segments the host keeps: a primary extension may not take one (the router and
// the api parts answer them before the primary's pages and files).
const FIRST_SEGMENTS: ReadonlySet<string> = new Set(ROOT_ROUTE_OWN);

// The shell is a library of the host, named by the shell key only; never an extension row.
const isShell = (id: string, doc: CloudInstallation) =>
  /^shell(-|$)/.test(id) || id === doc.shell?.package.split('/').pop();

const rowRefusals = (doc: CloudInstallation, seen: Set<string>) => (row: CloudRow, i: number) => {
  const at = `extensions[${i}].id`;
  const out: Refusal[] = [];
  const add = (fails: boolean, message: string) => fails && out.push({ path: at, message });
  add(seen.has(row.id), `${row.id} is listed twice`);
  add(RESERVED.has(row.id), `${row.id} is reserved`);
  // The pages service of a row is named {id}-pages (D81), so no row id may end that way.
  add(row.id.endsWith('-pages'), `${row.id} ends in -pages, the name of a pages service`);
  add(isShell(row.id, doc), `${row.id} is a shell package; name it in the shell key`);
  seen.add(row.id);
  return out;
};

const pagesRefusals = (doc: CloudInstallation): Refusal[] =>
  doc.extensions
    .flatMap((row, i) => (row.expose?.pages === 'public' ? [i] : []))
    .slice(1)
    .map((i) => ({
      path: `extensions[${i}].expose.pages`,
      message: 'a second row serves pages (one per app host)',
    }));

// A host with a shell names one primary extension. Its pages are at / and /<page>, and its api
// part answers the files at /; a public pages part would want the same paths.
const primaryRefusals = (doc: CloudInstallation): Refusal[] => {
  const { primary } = doc;
  if (primary === undefined) return [];
  const out: Refusal[] = [];
  const add = (fails: boolean, message: string) => fails && out.push({ path: 'primary', message });
  add(!doc.shell, 'a primary extension needs the shell key: the shell shows its app');
  add(FIRST_SEGMENTS.has(primary), `${primary} is a reserved first segment of this host`);
  add(
    !doc.extensions.some((e) => e.id === primary && e.expose?.app === 'public'),
    `${primary} is no row of this host with a public app part`
  );
  add(
    doc.extensions.some((e) => e.expose?.pages === 'public'),
    'a public pages part and the primary extension both answer /'
  );
  return out;
};

// The path leads to an api that this host answers: a remote, or a row with a public api.
const preferencesRefusals = ({ shell, extensions, remotes = [] }: CloudInstallation): Refusal[] => {
  const id = shell?.preferences && PREFERENCES_PATH.exec(shell.preferences)?.[1];
  if (!id) return [];
  const row = extensions.some((e) => e.id === id && e.expose?.api === 'public');
  if (row || remotes.some((r) => r.id === id)) return [];
  const message = `${id} is no remote and no row with a public api`;
  return [{ path: 'shell.preferences', message }];
};

// The switch shows the open host as selected, so the list holds it.
const hostsRefusals = ({ host, shell }: CloudInstallation): Refusal[] =>
  !shell?.hosts || shell.hosts.includes(host)
    ? []
    : [{ path: 'shell.hosts', message: `${host}, the name of this host, is missing` }];

// The plain admin token opens every extension's admin routes: only an admin-only host may ask for it.
const adminRefusals = (doc: CloudInstallation): Refusal[] =>
  doc.access?.role === ADMIN_ROLE
    ? []
    : doc.extensions.flatMap((row, i) =>
        row.admin
          ? [{ path: `extensions[${i}].admin`, message: 'needs access.role admin on this host' }]
          : []
      );

// A remote id runs nothing here: no row, no primary, listed once.
const remoteRefusals = (doc: CloudInstallation): Refusal[] => {
  const seen = new Set<string>();
  return (doc.remotes ?? []).flatMap(({ id }, i) => {
    const local = doc.extensions.some((row) => row.id === id) || doc.primary === id;
    const twice = seen.has(id);
    seen.add(id);
    const why = twice ? `${id} is listed twice` : local ? `${id} is a row of this host` : '';
    const reserved = RESERVED.has(id) && `${id} is reserved`;
    const message = why || reserved;
    return message ? [{ path: `remotes[${i}].id`, message }] : [];
  });
};

// An accepted id is a row of this host, listed once.
const acceptRefusals = (doc: CloudInstallation): Refusal[] =>
  (doc.accepts ?? []).flatMap((id, i, all) => {
    const local = doc.extensions.some((row) => row.id === id);
    const message =
      all.indexOf(id) < i ? `${id} is listed twice` : !local && `${id} is no row of this host`;
    return message ? [{ path: `accepts[${i}]`, message }] : [];
  });

// The view is a row of this host; a source is a row or a remote, listed once.
const gatewayRefusals = ({ gateway, extensions, remotes = [] }: CloudInstallation): Refusal[] => {
  const view = gateway?.view;
  const noRow = view !== undefined && !extensions.some((row) => row.id === view);
  const sources = (gateway?.sources ?? []).flatMap((id, i, all) => {
    const known = [...extensions, ...remotes].some((row) => row.id === id);
    const message =
      all.indexOf(id) < i ? `${id} is listed twice` : !known && `${id} is no row and no remote`;
    return message ? [{ path: `gateway.sources[${i}]`, message }] : [];
  });
  return noRow
    ? [...sources, { path: 'gateway.view', message: `${view} is no row of this host` }]
    : sources;
};

// An alias leads to a row, and one origin names one address for a path and for a target.
const aliasRefusals = ({ aliases = [], extensions }: CloudInstallation): Refusal[] =>
  aliases.flatMap(({ origin, path, to }, i) => {
    const before = aliases.slice(0, i).filter((a) => a.origin === origin);
    const out: Refusal[] = [];
    const add = (fails: boolean, key: string, message: string) =>
      fails && out.push({ path: `aliases[${i}].${key}`, message });
    const twice = `is listed twice for ${origin}`;
    add(
      before.some((a) => a.path === path),
      'path',
      `${path} ${twice}`
    );
    add(
      before.some((a) => a.to === to),
      'to',
      `${to} ${twice}`
    );
    add(!extensions.some(({ id }) => to === `/mcp/${id}`), 'to', `${to} is no row of this host`);
    return out;
  });

const pathOf = (path: PropertyKey[]) =>
  path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .slice(1) || '(file)';

const issuesOf = (error: z.ZodError): Refusal[] =>
  error.issues.map((i) => ({ path: pathOf(i.path), message: i.message }));

// folder: the name of the host's folder (--check); the start has none, its mount is fixed.
const fileRefusals = (doc: CloudInstallation, folder?: string): Refusal[] => {
  const host =
    folder !== undefined && doc.host !== folder
      ? [{ path: 'host', message: `${doc.host} is not the folder name ${folder}` }]
      : [];
  const seen = new Set<string>();
  return [
    ...host,
    ...doc.extensions.flatMap(rowRefusals(doc, seen)),
    ...pagesRefusals(doc),
    ...primaryRefusals(doc),
    ...preferencesRefusals(doc),
    ...hostsRefusals(doc),
    ...adminRefusals(doc),
    ...remoteRefusals(doc),
    ...acceptRefusals(doc),
    ...gatewayRefusals(doc),
    ...aliasRefusals(doc),
  ];
};

export interface CheckedInstallation {
  installation?: CloudInstallation;
  refusals: string[];
}

// Each refusal as one line `installation.json <path>: <message>`; the installation once it parses.
export const checkInstallation = (value: unknown, folder?: string): CheckedInstallation => {
  const parsed = CloudInstallationSchema.safeParse(value);
  const found = parsed.success ? fileRefusals(parsed.data, folder) : issuesOf(parsed.error);
  const refusals = found.map((r) => `installation.json ${r.path}: ${r.message}`);
  return parsed.success ? { installation: parsed.data, refusals } : { refusals };
};
