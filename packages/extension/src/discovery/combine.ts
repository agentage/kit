import {
  entryOfDocument,
  sortAnswers,
  type AcceptBuild,
  type Answer,
  type Refusal,
} from './combine-answers.js';
import {
  HostDocumentSchema,
  type Expose,
  type HostDocument,
  type HostEntry,
  type HostKind,
  type Program,
} from './host-document.schema.js';
import { routeTable, type Route, type Served } from './route-table.js';
import { SERVES_KINDS } from './served.schema.js';

export { entryOfDocument, type AcceptBuild, type Answer, type Refusal } from './combine-answers.js';
export { type Route } from './route-table.js';

// The rows of installation.json the combine reads; other keys are ignored.
export interface HostInstallation {
  host: string;
  shell?: { package: string; version: string };
  // The primary extension (a cloud host with a shell): it owns the root of the host.
  primary?: string;
  extensions: { id: string; version: string; enabled?: boolean; expose?: Expose }[];
}

export interface Combined {
  document: HostDocument;
  routes: Route[];
  refused: Refusal[];
}

type Row = HostInstallation['extensions'][number];

// What the caller knows of a row that no answer tells: a child that starts, or one that failed.
export type CallerState = 'starting' | 'failed';

const stateOf = (row: Row, served: Served[], told?: CallerState) => {
  if (row.enabled === false) return 'disabled';
  return told ?? (served.length ? 'running' : 'down');
};

// Parts and fields of every container of one id; the first document wins a field two give.
// An entry that is not running keeps the fields of the last good document the caller passes.
const entryOf = (row: Row, served: Served[], told?: CallerState): HostEntry => {
  const expose = row.expose ?? {};
  const state = stateOf(row, served, told);
  const docs = served.map((s) => entryOfDocument(s.doc));
  if (!docs.length) return { id: row.id, version: row.version, parts: [], expose, state };
  const parts = SERVES_KINDS.filter((kind) => docs.some((d) => d.parts.includes(kind)));
  return { ...docs.reduceRight((later, doc) => ({ ...later, ...doc })), parts, expose, state };
};

const documentOf = (input: CombineInput, entries: HostEntry[]) => {
  const { installation, kind, program } = input;
  const { shell, primary } = installation;
  const named = shell && { shell: { package: shell.package, version: shell.version } };
  const own = program && { program: { version: program.version, commit: program.commit } };
  const leads = primary !== undefined && { primary };
  const { host } = installation;
  return HostDocumentSchema.parse({ host, kind, ...own, ...named, ...leads, extensions: entries });
};

const pagesRefusal = (route: Route, site?: Route): Refusal => ({
  upstream: route.upstream,
  id: route.id,
  reason: `a second pages route: / is ${site?.id ?? ''}`,
});

export interface CombineInput {
  kind: HostKind;
  installation: HostInstallation;
  answers: Answer[];
  // By id; unset, a row is running when a container answered for it, else down.
  states?: Record<string, CallerState>;
  // The program that serves the document (cloud); the document then reports it.
  program?: Program;
  // Takes an answer of another version or build; unset, each one is refused.
  acceptBuild?: AcceptBuild;
}

// No I/O: the installation and each container's answer in; the host document and routes out.
// Throws only on an installation the host schema refuses (two rows of one id, a primary that
// no live row with a public app part carries); a bad answer is refused.
export const combineHost = (input: CombineInput): Combined => {
  const { installation, answers, states } = input;
  const { byId, refused } = sortAnswers(installation.extensions, answers, input.acceptBuild);
  const rows = installation.extensions.map((row) => {
    const served = byId.get(row.id) ?? [];
    return { entry: entryOf(row, served, states?.[row.id]), served };
  });
  const document = documentOf(
    input,
    rows.map((r) => r.entry)
  );
  const { routes, dropped } = routeTable(rows);
  const site = routes.find((r) => r.part === 'pages');
  return { document, routes, refused: [...refused, ...dropped.map((r) => pagesRefusal(r, site))] };
};
