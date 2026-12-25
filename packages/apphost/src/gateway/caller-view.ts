import { z } from 'zod';
import { type Log } from '@agentage/extension/internal';
import { type GatewayCaller, isLimit } from './caller.js';
import { createKeptMap, type KeptEntry } from './kept-map.js';
import { GATEWAY_LIMITS } from './limits.js';

const { viewSources, viewHiddenTools, viewKeepMs, viewRetryMs } = GATEWAY_LIMITS;
const ALL_TOOLS = { on: true, hiddenTools: [] };

const SourceViewSchema = z.object({
  on: z.boolean(),
  hiddenTools: z.array(z.string()).max(viewHiddenTools),
});
const ViewAnswerSchema = z.object({
  success: z.literal(true),
  data: z.object({
    sources: z
      .record(z.string(), SourceViewSchema)
      .refine((sources) => Object.keys(sources).length <= viewSources),
  }),
});

// What one caller sees, by extension id; hiddenTools has full listed names, {id}_{tool}.
export type Visibility = ReadonlyMap<string, z.infer<typeof SourceViewSchema>>;

// The one rule for listed and callable.
export const isVisible = (view: Visibility, id: string, tool: string): boolean => {
  const row = view.get(id);
  return row !== undefined && row.on && !row.hiddenTools.includes(tool);
};

interface Kept extends KeptEntry {
  until: number;
  view: Promise<Visibility | undefined>;
}

// caller: the hash of a credential. read: asks with the token of that caller; undefined: it failed.
export type CallerViews = (
  caller: string,
  read: () => Promise<Visibility | undefined>,
  retryMs?: number
) => Promise<Visibility | undefined>;

// The view of one caller, kept viewKeepMs. A failed read gives the last good view of that caller.
// That view has no age limit: after it the caller would see each tool that it turned off.
export const createCallerViews = (now = Date.now, maxBytes?: number): CallerViews => {
  const kept = createKeptMap<Kept>(maxBytes);
  return (caller, read, retryMs = viewRetryMs) => {
    const last = kept.get(caller);
    if (last && last.until > now()) return last.view;
    const ask = async () => {
      const fresh = await read();
      // Not asked again at once: each request would wait for the deadline of a dead extension.
      if (!fresh) entry.until = now() + retryMs;
      const view = fresh ?? (await last?.view);
      if (view && kept.get(caller) === entry) kept.weigh(entry, [...view]);
      return view;
    };
    const entry: Kept = { until: now() + viewKeepMs, view: ask(), bytes: 0 };
    kept.add(caller, entry);
    return entry.view;
  };
};

// The extension that answers which sources and tools a caller sees.
export interface ViewSource {
  id: string;
  // The rows and the remotes of the installation: a view opens no other id.
  known: ReadonlySet<string>;
  views: CallerViews;
  // Its answer as sent, not checked; undefined: none. It never throws.
  ask(token: string): Promise<unknown>;
}

export interface ViewDeps {
  // The ids of the installation key `gateway`.
  sources: readonly string[];
  view?: ViewSource | undefined;
  log: Log;
}

const readView = async (
  { id, known, ask }: ViewSource,
  token: string | null,
  log: Log
): Promise<Visibility | undefined> => {
  const answer = token === null ? undefined : await ask(token);
  const parsed = ViewAnswerSchema.safeParse(answer);
  if (parsed.success)
    return new Map(Object.entries(parsed.data.data.sources).filter(([row]) => known.has(row)));
  const reason = token === null ? 'no_token' : answer === undefined ? 'no_answer' : 'bad_answer';
  log.warn('mcp view not read', { extension: id, reason });
  return undefined;
};

// Every tool of each source.
export const allOf = ({ sources }: Pick<ViewDeps, 'sources'>): Visibility =>
  new Map(sources.map((source) => [source, ALL_TOOLS]));

// The one place that decides what a caller sees. good: the view of now, or the last good one.
// With none, a call must not run: the tool can be one that the caller turned off.
export const seenBy = async (
  deps: ViewDeps,
  caller: GatewayCaller
): Promise<{ good?: Visibility | undefined; limit?: unknown }> => {
  const { view, log } = deps;
  if (!view) return { good: allOf(deps) };
  let limit: unknown;
  const token = await caller.tokenOf(view.id).catch((err: unknown) => {
    if (isLimit(err)) limit = err;
    return null;
  });
  // auth gives this credential no view, as for a token of one source: the token rule decides.
  if (token === undefined) return { good: allOf(deps) };
  // With no token no request waits for the extension, so the next one can ask at once.
  const retryMs = token === null ? 0 : viewRetryMs;
  const good = await view.views(caller.key, () => readView(view, token, log), retryMs);
  return { good, limit };
};
