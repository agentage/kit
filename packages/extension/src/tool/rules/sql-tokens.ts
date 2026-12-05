export type Token = { text: string; line: number; kind: 'word' | 'ident' | 'string' | 'punct' };

type Read = { end: number; tokens: Token[] };

const WORD = /[A-Za-z0-9_][\w$]*/y;
const DOLLAR = /\$(?:[A-Za-z_]\w*)?\$/y;
const lines = (text: string): number => text.split('\n').length - 1;

const match = (re: RegExp, sql: string, i: number): string | undefined => {
  re.lastIndex = i;
  return re.exec(sql)?.[0];
};

// A quote closes at its first single quote; a doubled one is a quote inside.
const quoted = (sql: string, i: number, line: number): Read => {
  const q = sql[i] ?? "'";
  let end = i + 1;
  while (end < sql.length && (sql[end] !== q || sql[end + 1] === q)) end += sql[end] === q ? 2 : 1;
  const text = sql.slice(i + 1, end).replaceAll(q + q, q);
  return { end: end + 1, tokens: [{ text, line, kind: q === "'" ? 'string' : 'ident' }] };
};

// A block comment nests, as in postgres.
const blockEnd = (sql: string, i: number): number => {
  let depth = 0;
  for (let at = i; at < sql.length - 1; at++) {
    const two = sql.slice(at, at + 2);
    depth += two === '/*' ? 1 : two === '*/' ? -1 : 0;
    if (two === '/*' || two === '*/') at++;
    if (depth === 0) return at + 1;
  }
  return sql.length;
};

// The body of a dollar-quoted run is code: a DO block or a function can hold any statement.
const dollar = (sql: string, i: number, tag: string, line: number): Read => {
  const close = sql.indexOf(tag, i + tag.length);
  const end = close < 0 ? sql.length : close;
  return {
    end: close < 0 ? end : end + tag.length,
    tokens: tokenize(sql.slice(i + tag.length, end), line),
  };
};

const readAt = (sql: string, i: number, line: number): Read => {
  const c = sql.charAt(i);
  if (c === "'" || c === '"') return quoted(sql, i, line);
  if (sql.startsWith('--', i))
    return { end: sql.indexOf('\n', i) < 0 ? sql.length : sql.indexOf('\n', i), tokens: [] };
  if (sql.startsWith('/*', i)) return { end: blockEnd(sql, i), tokens: [] };
  const tag = match(DOLLAR, sql, i);
  if (tag) return dollar(sql, i, tag, line);
  const word = match(WORD, sql, i);
  if (word)
    return { end: i + word.length, tokens: [{ text: word.toLowerCase(), line, kind: 'word' }] };
  return { end: i + 1, tokens: /\s/.test(c) ? [] : [{ text: c, line, kind: 'punct' }] };
};

// Words (lower case), quoted names, strings and punctuation, with comments dropped; no SQL is run.
export const tokenize = (sql: string, firstLine = 1): Token[] => {
  const out: Token[] = [];
  let line = firstLine;
  for (let i = 0; i < sql.length;) {
    const { end, tokens } = readAt(sql, i, line);
    out.push(...tokens);
    line += lines(sql.slice(i, end));
    i = end;
  }
  return out;
};

export const statements = (tokens: Token[]): Token[][] => {
  const out: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === 'punct' && token.text === ';') out.push([]);
    else out[out.length - 1]?.push(token);
  }
  return out.filter((statement) => statement.length > 0);
};
