import { z } from 'zod';
import { fail } from '@agentage/extension/internal';
import { type Credential } from './cloud-credentials.js';
import { claimsOf } from './cloud-ingest.js';
import { ROUTER_KEY_HEADER } from './router-key.js';
import { type SessionUser } from './session.js';

// held: no access in the body, so auth gives the verb the input holds (a PAT or an OAuth bearer).
// wide: auth's plain `admin` token (no `{id}:` prefix), only for a row with `admin: true`.
export type Access = 'read' | 'write' | 'admin' | 'held' | 'wide';

export interface ExchangeAnswer {
  token: string;
  user: SessionUser;
  expiresAt: string;
}

// The token of one extension: null when signed out, false when the level is refused (403) or not offered (400).
export type Outcome = ExchangeAnswer | null | false;

export interface AskOptions {
  issuer: string;
  fetcher: typeof fetch;
  timeoutMs: number;
  routerKey?: string;
}

const AnswerSchema = z.object({
  data: z.object({
    // The shape auth mints: aga_ and a three-part JWT; anything else is a broken auth.
    token: z.string().regex(/^aga_[\w-]+\.[\w-]+\.[\w-]+$/),
    user: z.object({ id: z.string().min(1), email: z.string().optional() }),
    expiresAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  }),
});

// An outage is a 503, never a 401: a signed-in user must not look signed out.
export const authDown = (message: string) => fail('UNAVAILABLE', message, { retryAfter: 5 });

const answerOf = async (res: Response): Promise<ExchangeAnswer> => {
  const body: unknown = await res.json().catch(() => undefined);
  const parsed = AnswerSchema.safeParse(body);
  if (!parsed.success) throw authDown('auth sent an answer this host cannot read');
  const { token, user, expiresAt } = parsed.data.data;
  return { token, expiresAt, user: { id: user.id, ...(user.email && { email: user.email }) } };
};

// auth's 429 is the 503 of today; `limited` (seconds) lets the exchange-all path answer 429.
const limitedOf = (res: Response) =>
  Object.assign(authDown('auth cannot exchange now'), {
    limited: Math.min(Math.max(Number(res.headers.get('retry-after')) || 60, 1), 900),
  });

const bodyOf = (id: string, access: Access) => {
  if (access === 'wide') return { extension: id, access: 'admin', wide: true };
  return { extension: id, ...(access !== 'held' && { access }) };
};

// An auth that ignores `wide` answers {id}:admin: a scope other than asked is no token (403, cached).
const scopeFits = ({ token }: ExchangeAnswer, access: Access) =>
  (claimsOf(token).scope === 'admin') === (access === 'wide');

const post = (options: AskOptions, credential: Credential, id: string, access: Access) =>
  options
    .fetcher(`${options.issuer}/account/extension-token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...credential,
        ...(options.routerKey && { [ROUTER_KEY_HEADER]: options.routerKey }),
      },
      body: JSON.stringify(bodyOf(id, access)),
      signal: AbortSignal.timeout(options.timeoutMs),
      // A redirect would send the credential to, and take a token from, another host.
      redirect: 'error',
    })
    .catch(() => {
      throw authDown('auth is unreachable');
    });

// One exchange at auth: 201 the token, 403 or 400 this level unavailable, 429 or 5xx down, any other status signed out.
export const askAuth = async (
  options: AskOptions,
  credential: Credential,
  id: string,
  access: Access
): Promise<Outcome> => {
  const res = await post(options, credential, id, access);
  if (res.status === 201) {
    const answer = await answerOf(res);
    return scopeFits(answer, access) && answer;
  }
  // The body of any other status is not read: free the connection.
  void res.body?.cancel().catch(() => undefined);
  if (res.status === 403 || res.status === 400) return false;
  if (res.status === 429) throw limitedOf(res);
  if (res.status === 429 || res.status >= 500) throw authDown('auth cannot exchange now');
  return null;
};
