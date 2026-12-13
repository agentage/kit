import { statements, tokenize, type Token } from './sql-tokens.js';

// Column names that say a row belongs to a user: user data goes to a database of users (ctx.db).
export const USER_COLUMNS = [
  'user',
  'user_id',
  'user_sub',
  'owner',
  'owner_id',
  'owner_sub',
  'sub',
  'account',
  'account_id',
  'email',
];

export type UserColumn = { table: string; column: string; line: number };

const NOT_COLUMNS = ['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude', 'like'];
const SKIP = [
  'if',
  'not',
  'exists',
  'only',
  'or',
  'replace',
  'global',
  'local',
  'temp',
  'temporary',
  'unlogged',
];
const isName = (t: Token | undefined) => t?.kind === 'word' || t?.kind === 'ident';
const text = (t: Token) => t.text.toLowerCase();

// The table name after `table` (the last part of schema.table) and the index after it.
const tableAt = (s: Token[], from: number): { table: string; next: number } | undefined => {
  let i = from;
  while (s[i]?.kind === 'word' && SKIP.includes(s[i]!.text)) i++;
  if (!isName(s[i])) return undefined;
  while (s[i + 1]?.text === '.' && isName(s[i + 2])) i += 2;
  return { table: text(s[i]!), next: i + 1 };
};

// The first word of each column definition between the parentheses of a create table.
const createdColumns = (s: Token[], from: number): Token[] => {
  const out: Token[] = [];
  let depth = 0;
  let first = true;
  for (const t of s.slice(from)) {
    if (t.kind === 'punct' && t.text === '(') depth++;
    else if (t.kind === 'punct' && t.text === ')') depth--;
    else if (depth === 1 && t.kind === 'punct' && t.text === ',') first = true;
    else if (depth === 1 && first) {
      first = false;
      if (isName(t) && !(t.kind === 'word' && NOT_COLUMNS.includes(t.text))) out.push(t);
    }
    if (depth === 0 && !first) break;
  }
  return out;
};

// rename column x to <name> and rename x to <name>; not rename to (a table) or rename constraint.
const renamedColumn = (s: Token[], i: number): Token[] => {
  const at = s[i + 1]?.text === 'column' ? i + 2 : i + 1;
  if (!isName(s[at]) || ['to', 'constraint'].includes(text(s[at]!))) return [];
  return s[at + 1]?.text === 'to' && isName(s[at + 2]) ? [s[at + 2]!] : [];
};

// alter table ... add [column] [if not exists] <name>, and rename [column] x to <name>.
const alteredColumns = (s: Token[], from: number): Token[] =>
  s.flatMap((t, i) => {
    if (i < from || t.kind !== 'word') return [];
    if (t.text === 'rename') return renamedColumn(s, i);
    if (t.text === 'add') {
      let at = i + 1;
      while (s[at]?.kind === 'word' && ['column', 'if', 'not', 'exists'].includes(s[at]!.text))
        at++;
      const name = s[at];
      return isName(name) && !(name!.kind === 'word' && NOT_COLUMNS.includes(name!.text))
        ? [name!]
        : [];
    }
    return [];
  });

const columnsOf = (s: Token[]): { table: string; columns: Token[] } | undefined => {
  const create = s[0]?.text === 'create' ? s.findIndex((t) => t.text === 'table') : -1;
  if (create > 0 && create < 5) {
    const at = tableAt(s, create + 1);
    return at && { table: at.table, columns: createdColumns(s, at.next) };
  }
  if (s[0]?.text !== 'alter' || s[1]?.text !== 'table') return undefined;
  const at = tableAt(s, 2);
  return at && { table: at.table, columns: alteredColumns(s, at.next) };
};

// Each column a migration creates or adds whose name says it holds a user id.
export const userColumns = (sql: string): UserColumn[] =>
  statements(tokenize(sql)).flatMap((s) => {
    const found = columnsOf(s);
    if (!found) return [];
    return found.columns
      .filter((c) => USER_COLUMNS.includes(text(c)))
      .map((c) => ({ table: found.table, column: text(c), line: c.line }));
  });
