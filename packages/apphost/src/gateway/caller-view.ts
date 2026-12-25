import { z } from 'zod';
import { type Log } from '@agentage/extension/internal';
import { type GatewayCaller } from './caller.js';
import { GATEWAY_LIMITS } from './limits.js';
import { type Visibility } from './visibility.js';

const { viewSources, viewHiddenTools, viewKeepMs, viewRetryMs } = GATEWAY_LIMITS;
const MAX_KEPT = 1000;
const ALL_TOOLS = { inMcp: true, hiddenTools: [] };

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

interface Kept {
  until: number;
  view: Promise<Visibility | undefined>;
}

// caller: the hash of a credential. read: asks with the token of that caller; undefined: it failed.
export type CallerViews = (
  caller: string,
  read: () => Promise<Visibility | undefined>
) => Promise<Visibility | undefined>;

// The view of one caller, kept viewKeepMs. A failed read gives the last good view of that caller.
export const createCallerViews = (now = Date.now): CallerViews => {
  const kept = new Map<string, Kept>();
  return (caller, read) => {
    const last = kept.get(caller);
    if (last && last.until > now()) return last.view;
    const ask = async () => {
      const view = await read();
      if (view) return view;
      // Not asked again at once: each request would wait for the deadline of a dead extension.
      entry.until = now() + viewRetryMs;
      return last?.view;
    };
    kept.delete(caller);
    const [oldest] = kept.keys();
    if (kept.size >= MAX_KEPT && oldest !== undefined) kept.delete(oldest);
    const entry: Kept = { until: now() + viewKeepMs, view: ask() };
    kept.set(caller, entry);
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
  if (parsed.success) {
    const rows = Object.entries(parsed.data.data.sources).filter(([source]) => known.has(source));
    const extensions = rows.map(([source, { on, hiddenTools }]) => [
      source,
      { inMcp: on, hiddenTools },
    ]);
    return { extensions: Object.fromEntries(extensions) };
  }
  const reason = token === null ? 'no_token' : answer === undefined ? 'no_answer' : 'bad_answer';
  log.warn('mcp view not read', { extension: id, reason });
  return undefined;
};

// The one place that decides what a caller sees. With no view: every tool of each source.
export const viewOf = async (
  { sources, view, log }: ViewDeps,
  caller: GatewayCaller
): Promise<Visibility> => {
  const all = { extensions: Object.fromEntries(sources.map((id) => [id, ALL_TOOLS])) };
  if (!view) return all;
  const token = await caller.tokenOf(view.id).catch(() => null);
  // auth gives this credential no view, as for a token of one source: the token rule decides.
  if (token === undefined) return all;
  return (await view.views(caller.key, () => readView(view, token, log))) ?? all;
};
