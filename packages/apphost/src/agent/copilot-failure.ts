import { type RunSpec } from '@agentage/extension/agents';
import { redact } from '../start-checks.js';
import { type Env } from './copilot-options.js';

export interface CopilotFailure {
  text: string;
  // Of the SDK: only the named codes below are ever read from it.
  facts: Record<string, unknown>;
}

const NEXT_STEP =
  'Check the sign-in with `gh auth status`, or wait and try again when the GitHub API limit is the cause.';
const CODE = /^[\w.-]{1,64}$/;
const MASK = '***';
// A sign-in that the child found by itself is unknown here, so its shape is masked too.
const TOKEN = /\b(?:gh[a-z]_|github_pat_)\w+|\bbearer\s+[\w.~+/=-]{8,}/gi;

// The runtime puts the codes on an event, and on the `data` of an error that it throws.
export const thrownFailure = (err: unknown): CopilotFailure => {
  const { data, code } = Object(err) as { data?: unknown; code?: unknown };
  return { text: String(err), facts: { errorCode: code, ...(Object(data) as object) } };
};

// Seen in SDK 2.0.16 when only the first account lookup fails: its code is the general -32603, so the text decides.
const ACCOUNT_CHANGED =
  'Error: Request session.create failed with message: SDK session authentication failed: ' +
  'Session authentication changed (construction: prepared=false, selected=true)';

// The runtime missed the account at the start and sent no request to a model.
export const isAccountMissed = ({ text, facts }: CopilotFailure): boolean =>
  facts.errorCode === 'no_account' ||
  (facts.errorCode === -32603 && text.startsWith(ACCOUNT_CHANGED));

// Every value that this host gave to the child and that no message may repeat.
export const secretsOf = ({ model, tools }: RunSpec, env: Env): string[] => {
  const headers = tools.kind === 'mcp' ? Object.values(tools.headers ?? {}) : [];
  const bare = headers.map((value) => value.replace(/^\w+ /, ''));
  const tokens = [env.COPILOT_GITHUB_TOKEN, env.GH_TOKEN, env.GITHUB_TOKEN];
  return [model.apiKey, ...headers, ...bare, ...tokens].filter((value) => value !== undefined);
};

const known = (secrets: string[]): Record<string, string> =>
  Object.fromEntries(secrets.filter(Boolean).map((secret) => [secret, secret]));
const mask = (text: string, secrets: string[]): string =>
  redact(text, known(secrets)).replace(TOKEN, MASK);

const codesOf = ({
  statusCode,
  errorType,
  errorCode,
  providerErrorCode,
}: CopilotFailure['facts']) => {
  const codes = [errorType, errorCode, providerErrorCode].filter(
    (code) => typeof code === 'string' && CODE.test(code)
  );
  return [
    ...new Set([...(typeof statusCode === 'number' ? [`HTTP ${statusCode}`] : []), ...codes]),
  ];
};

// signIn: the run uses the Copilot sign-in, so a refused one has a next step.
export const failureText = (
  { text, facts }: CopilotFailure,
  { signIn, secrets }: { signIn: boolean; secrets: string[] }
): string => {
  const codes = codesOf(facts);
  const base = text || 'the SDK sent a session error with no message';
  const said = codes.length > 0 ? `${base} (${codes.join(', ')})` : base;
  const refused = facts.errorType === 'authentication' || facts.statusCode === 401;
  return mask(signIn && refused ? `${said} ${NEXT_STEP}` : said, secrets);
};
