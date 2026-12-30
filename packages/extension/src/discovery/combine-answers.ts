import { DiscoveryDocumentSchema, type DiscoveryDocument } from './discovery.schema.js';
import { ExtensionEntrySchema } from './host-document.schema.js';
import { SHELL_API_IDS } from '../manifest/primitives.schema.js';
import { type Served } from './route-table.js';
import { SERVES_KINDS } from './served.schema.js';

// One container's answer at /.well-known/agentage-extension.json; null or undefined: no answer.
// expectedId: the installation id the caller listed this container for; unset, any id is taken.
export interface Answer {
  upstream: string;
  document: unknown;
  expectedId?: string;
}

export interface Refusal {
  upstream: string;
  id?: string;
  reason: string;
}

export interface AnswerRow {
  id: string;
  version: string;
  enabled?: boolean;
}

// Asked for each document of a good id and schema; null: it matches. True takes a mismatch.
export type AcceptBuild = (upstream: string, mismatch: string | null) => boolean;

type App = NonNullable<DiscoveryDocument['app']>;

// The build checks app.shell too, but a container answers what it likes: the host drops it here.
const appOf = (id: string, { shell, ...app }: App): App => ({
  ...app,
  ...(shell && (SHELL_API_IDS as readonly string[]).includes(id) && { shell }),
});

// The fields of one extension document that the host document repeats, app.shell by id only.
export const entryOfDocument = (doc: DiscoveryDocument) => ({
  id: doc.id,
  version: doc.version,
  commit: doc.commit,
  ...(doc.description && { description: doc.description }),
  parts: SERVES_KINDS.filter((kind) => doc.serves.includes(kind)),
  ...(doc.tools && { tools: doc.tools }),
  ...(doc.openapi && { openapi: doc.openapi }),
  ...(doc.icon && { icon: doc.icon }),
  ...(doc.color && { color: doc.color }),
  ...(doc.agents && { agents: doc.agents }),
  ...(doc.app && { app: appOf(doc.id, doc.app) }),
});

const issuesOf = (error: { issues: { path: PropertyKey[]; message: string }[] }) =>
  error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; ');

// Why a valid document still gives an entry the host schema refuses, or null when it does not.
export const entryRefusal = (doc: DiscoveryDocument): string | null => {
  const entry = { ...entryOfDocument(doc), expose: {}, state: 'running' };
  const parsed = ExtensionEntrySchema.safeParse(entry);
  return parsed.success ? null : `invalid entry: ${issuesOf(parsed.error)}`;
};

// Why an answer is never used for its row, or null when only its build can still refuse it.
const rowRefusal = (doc: DiscoveryDocument, row: AnswerRow | undefined) => {
  if (!row) return 'unknown id';
  return row.enabled === false ? 'disabled' : entryRefusal(doc);
};

// Only a service of the same version can be another build: a tolerated old one refuses no new one.
const mismatchOf = (doc: DiscoveryDocument, row?: AnswerRow, served: Served[] = []) => {
  if (row && doc.version !== row.version) return `version ${doc.version}, not ${row.version}`;
  const first = served.find((s) => s.doc.version === doc.version);
  return first && first.doc.commit !== doc.commit ? `another build than ${first.doc.commit}` : null;
};

type Sorted = { byId: Map<string, Served[]>; refused: Refusal[] };

// The ids some answer is listed for: an unlisted answer never joins them.
type Context = {
  rows: AnswerRow[];
  listed: Set<string>;
  byId: Sorted['byId'];
  accept: AcceptBuild;
};

const idRefusal = (doc: DiscoveryDocument, expectedId: string | undefined, listed: Set<string>) => {
  if (expectedId === undefined) return listed.has(doc.id) ? 'not listed for this id' : null;
  return doc.id === expectedId ? null : `claims another id: ${doc.id}`;
};

// The answer's refusal, or the container it adds to its id.
const judge = ({ rows, listed, byId, accept }: Context, answer: Answer): Refusal | Served => {
  const { upstream, document, expectedId } = answer;
  const parsed = DiscoveryDocumentSchema.safeParse(document);
  if (!parsed.success) return { upstream, reason: `invalid: ${issuesOf(parsed.error)}` };
  const doc = parsed.data;
  const claim = idRefusal(doc, expectedId, listed);
  if (claim) return { upstream, id: expectedId ?? doc.id, reason: claim };
  const row = rows.find((r) => r.id === doc.id);
  const bad = rowRefusal(doc, row);
  if (bad) return { upstream, id: doc.id, reason: bad };
  const mismatch = mismatchOf(doc, row, byId.get(doc.id));
  const taken = accept(upstream, mismatch) || mismatch === null;
  return taken ? { upstream, doc } : { upstream, id: doc.id, reason: mismatch };
};

const sortOne = (context: Context, refused: Refusal[], answer: Answer) => {
  const out = judge(context, answer);
  const { byId } = context;
  if ('reason' in out) refused.push(out);
  else byId.set(out.doc.id, [...(byId.get(out.doc.id) ?? []), out]);
};

// Each valid answer under its id, in answer order; every other answer is refused with its reason.
export const sortAnswers = (
  rows: AnswerRow[],
  answers: Answer[],
  accept: AcceptBuild = () => false
): Sorted => {
  const listed = new Set(answers.flatMap((a) => (a.expectedId ? [a.expectedId] : [])));
  const context: Context = { rows, listed, byId: new Map(), accept };
  const refused: Refusal[] = [];
  for (const answer of answers)
    if (answer.document !== null && answer.document !== undefined)
      sortOne(context, refused, answer);
  return { byId: context.byId, refused };
};
