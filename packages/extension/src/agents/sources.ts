import { type RunEvent } from './run-event.schema.js';

export interface RunSource {
  path: string;
  read: boolean;
}

// A note path is the whole text of a code span, or a link target up to `.md` (a name can have a space).
const TITLE = /(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?/.source;
const NOTE_PATHS = new RegExp(
  '`([^`\\n]+\\.md) *`|\\]\\(<?([^()\\n<>#]+\\.md)(?:#[^()\\n>]*)?>?' + TITLE + '\\)',
  'g'
);

const citedIn = (output: string): Set<string> => {
  const found = [...output.matchAll(NOTE_PATHS)].map(([, code, link]) =>
    (code ?? link ?? '').trim()
  );
  return new Set(found.filter((path) => !path.includes('://')));
};

const stringsOf = (args: unknown): string[] =>
  Object.values(args ?? {}).filter((value) => typeof value === 'string');

const readIn = (events: RunEvent[]): Set<string> => {
  const done = new Set(
    events.flatMap((event) => (event.type === 'tool.completed' && event.ok ? [event.call] : []))
  );
  return new Set(
    events.flatMap((event) =>
      event.type === 'tool.started' && done.has(event.call) ? stringsOf(event.args) : []
    )
  );
};

// Each note path of an answer once, in its order; read: a tool call that worked got this path.
export const sourcesOf = (output: string, events: RunEvent[]): RunSource[] => {
  const read = readIn(events);
  return [...citedIn(output)].map((path) => ({ path, read: read.has(path) }));
};
