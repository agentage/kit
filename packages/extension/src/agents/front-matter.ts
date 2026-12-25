// A strict subset of YAML: one "key: value" on each line; a list or a map is [a, b] or { a: 1 }.
type Next = () => string;

export interface FrontMatter {
  data: Record<string, unknown>;
  body: string;
}

const FENCED = /^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n([\s\S]*))?$/;
const KEY = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/;
const TOKEN =
  /\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[[\]{},]|:(?=\s)|[^\s"'[\]{},:#&*!|>%@`~](?:[^\s,[\]{}:]|:(?=\S)|[ \t]+(?=[^\s#,[\]{}:]))*)/y;
const LITERAL = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?)$/;

const REFUSED =
  'is not supported: one "key: value" on a line, a list as [a, b], a map as { a: 1 }, and quotes around a text with ": " in it';

const scalar = (text: string): unknown => {
  if (text.startsWith('"')) return JSON.parse(text);
  if (text.startsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  if (/^[\]},:]/.test(text)) throw new Error(REFUSED);
  return LITERAL.test(text) ? JSON.parse(text) : text;
};

const uniqueEntries = (entries: [string, unknown][]): Record<string, unknown> => {
  const keys = entries.map(([key]) => key);
  const twice = keys.find((key, at) => keys.indexOf(key) !== at);
  if (twice) throw new Error(`has the key ${twice} twice`);
  return Object.fromEntries(entries);
};

// The items up to the closing bracket; each needs a comma or the bracket after it.
const until = <T>(next: Next, close: string, item: (token: string) => T): T[] => {
  const items: T[] = [];
  for (let token = next(); token !== close;) {
    items.push(item(token));
    token = next();
    if (token === ',') token = next();
    else if (token !== close) throw new Error(REFUSED);
  }
  return items;
};

const flow = (next: Next, token: string): unknown => {
  if (token === '[') return until(next, ']', (item) => flow(next, item));
  if (token !== '{') return scalar(token);
  const entries = until(next, '}', (key): [string, unknown] => {
    if (!KEY.test(`${key}:`) || next() !== ':') throw new Error(REFUSED);
    return [key, flow(next, next())];
  });
  return uniqueEntries(entries);
};

const flowValue = (text: string): unknown => {
  const token = new RegExp(TOKEN);
  const next = () => {
    const found = token.exec(text)?.[1];
    if (found === undefined) throw new Error(REFUSED);
    return found;
  };
  const value = flow(next, next());
  if (!/^(?:\s+#.*|\s*)$/.test(text.slice(token.lastIndex))) throw new Error(REFUSED);
  return value;
};

const valueOf = (text: string): unknown => {
  if (/^["'[{]/.test(text)) return flowValue(text);
  const plain = text.replace(/(?:^|\s+)#.*$/, '').trim();
  if (/^[&*!|>%@`~\]},?]|^-(?:\s|$)|:(?:\s|$)|^$/.test(plain)) throw new Error(REFUSED);
  return scalar(plain);
};

const entryAt = (line: string, at: number): [string, unknown] => {
  const [, key = '', text = ''] = KEY.exec(line.trimEnd()) ?? [];
  try {
    return [key, valueOf(text)];
  } catch (err) {
    const problem = err instanceof SyntaxError ? REFUSED : (err as Error).message;
    throw new Error(`line ${at} ${problem}`, { cause: err });
  }
};

export const readFrontMatter = (text: string): FrontMatter => {
  const [found, block = '', body = ''] = FENCED.exec(text.replaceAll('\r\n', '\n')) ?? [];
  if (found === undefined) throw new Error('needs front matter between two --- lines at its start');
  // Line 1 of the file is the opening fence.
  const entries = block
    .split('\n')
    .flatMap((line, index) => (/^\s*(?:#|$)/.test(line) ? [] : [entryAt(line, index + 2)]));
  return { data: uniqueEntries(entries), body: body.trim() };
};
