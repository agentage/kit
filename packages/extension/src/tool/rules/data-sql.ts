import { type Token } from './sql-tokens.js';

export type SqlRule = {
  id: string;
  dialect: 'postgres' | 'sqlite' | 'both';
  message: string;
  warning?: true;
  at: (statement: Token[]) => Token | undefined;
};

const is = (token: Token | undefined, text: string): boolean =>
  token?.kind === 'word' && token.text === text;

// The first token where these words follow each other.
const find = (s: Token[], ...path: string[]): Token | undefined =>
  s.find((_, i) => path.every((word, k) => is(s[i + k], word)));

const any = (...tests: Array<Token | undefined>): Token | undefined => tests.find(Boolean);

const named = (s: Token[], prefix: string): Token | undefined =>
  s.find((t) => t.kind === 'word' && t.text.startsWith(prefix));

const setRole = (s: Token[]) =>
  any(
    find(s, 'set', 'role'),
    find(s, 'set', 'local', 'role'),
    find(s, 'set', 'session', 'role'),
    find(s, 'reset', 'role'),
    find(s, 'session', 'authorization'),
    find(s, 'set', 'authorization')
  );

// set_config('agentage.x', ...) and SET [LOCAL] agentage.x.
const setting = (s: Token[]) =>
  s.find((t, i) => {
    if (is(t, 'set_config'))
      return s[i + 2]?.kind === 'string' && s[i + 2]?.text.toLowerCase().startsWith('agentage.');
    const at = is(s[i + 1], 'local') || is(s[i + 1], 'session') ? i + 2 : i + 1;
    return is(t, 'set') && is(s[at], 'agentage') && s[at + 1]?.text === '.';
  });

const grantsRole = (s: Token[]) => (is(s[0], 'grant') ? named(s, 'agentage_') : undefined);

const CREATE_SKIP = ['or', 'replace', 'temp', 'temporary', 'recursive', 'materialized'];

// A view, or a materialized one (which cannot be security_invoker), with no security_invoker.
const bareView = (s: Token[]) => {
  if (!is(s[0], 'create')) return undefined;
  const at = s.findIndex((t, i) => i > 0 && !CREATE_SKIP.includes(t.text));
  const view = s[at];
  return is(view, 'view') && !s.some((t) => is(t, 'security_invoker')) ? view : undefined;
};

const reference = (s: Token[]) =>
  is(s[0], 'grant') || is(s[0], 'revoke') ? undefined : find(s, 'references');

export const SQL_RULES: SqlRule[] = [
  {
    id: 'data-policy',
    dialect: 'postgres',
    message: 'turns off or changes row security: the policy agentage_owner is the kit own',
    at: (s) =>
      any(
        find(s, 'disable', 'row', 'level', 'security'),
        find(s, 'no', 'force', 'row', 'level', 'security'),
        find(s, 'policy') && s.find((t) => t.text === 'agentage_owner')
      ),
  },
  {
    id: 'data-privilege',
    dialect: 'postgres',
    message: 'changes who the migration runs as or the roles of the platform',
    at: (s) =>
      any(
        find(s, 'security', 'definer'),
        setRole(s),
        setting(s),
        find(s, 'alter', 'role'),
        find(s, 'create', 'role'),
        find(s, 'alter', 'user'),
        find(s, 'create', 'user'),
        grantsRole(s)
      ),
  },
  {
    id: 'data-truncate',
    dialect: 'postgres',
    message: 'TRUNCATE is not filtered by row security: it empties the rows of every user',
    at: (s) => find(s, 'truncate'),
  },
  {
    id: 'data-view',
    dialect: 'postgres',
    message: 'a view without security_invoker runs as its owner and shows all rows',
    at: bareView,
  },
  {
    id: 'data-reference',
    dialect: 'both',
    warning: true,
    message: 'a reference can reveal that a row of another user exists: put owner_sub in the key',
    at: reference,
  },
  {
    id: 'data-sqlite',
    dialect: 'sqlite',
    message: 'the daemon refuses it in a SQLite database: no ATTACH, load_extension or PRAGMA',
    at: (s) =>
      any(
        find(s, 'attach'),
        find(s, 'detach'),
        find(s, 'load_extension'),
        find(s, 'pragma'),
        is(s[0], 'vacuum') ? find(s, 'into') : undefined
      ),
  },
];
