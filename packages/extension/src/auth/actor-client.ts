import { SharedError, type SharedErrorCode } from '../shared/shared-error.js';

// The actor routes of auth (auth docs/tokens.md, "Actor token"): a worker key mints a 300 s token for one
// granted user, or checks the grant and mints nothing. The key and the token are never in a message.
export type ActorAccess = 'read' | 'write';
export interface Grant {
  granted: boolean;
  scopes: string[];
}
// expiresAt: local ms, from the life the token states and the local start of the call (no clock skew).
export interface Minted {
  token: string;
  expiresAt: number;
  lifeMs: number;
}

export const ACTOR_KEY_HEADER = 'x-agentage-actor-key';
// The rules of auth, checked here first, so a bad value costs no call.
export const ACTOR_USER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const ACTOR_RUN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WAIT_MS = 10_000;
const MAX_LIFE_S = 300;

export interface ActorClientInput {
  // The auth origin, AGENTAGE_ISSUER.
  issuer: string;
  ext: string;
  key: string;
  fetch?: typeof fetch;
  waitMs?: number;
  now?: () => number;
}

export interface ActorClient {
  mint(user: string, access: ActorAccess, run: string): Promise<Minted>;
  grant(user: string): Promise<Grant>;
}

const fault = (code: SharedErrorCode, why: string, retryAfterS?: number) =>
  new SharedError(code, `actor token: ${why}`, retryAfterS ? { retryAfterS } : {});

type Envelope = { data?: Record<string, unknown>; error?: { code?: unknown } };

// By the code of the answer; any answer that is not one of these is UNAVAILABLE, never "no grant".
const refusalOf = (res: Response, body: Envelope, scope: string): SharedError => {
  const code = body.error?.code;
  if (res.status === 403 && code === 'consent_needed')
    return fault('CONSENT_NEEDED', `the user has not granted ${scope}`);
  if (res.status === 429) {
    const wait = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
    return fault(
      'RATE_LIMITED',
      'auth asks to wait',
      Number.isFinite(wait) && wait > 0 ? wait : 60
    );
  }
  if (res.status === 403 && code === 'FORBIDDEN')
    return fault(
      'FORBIDDEN',
      `auth refuses ${scope} to this actor key (other extension, disabled or outside its scopes)`
    );
  if (res.status === 401) return fault('UNAVAILABLE', 'auth does not know the actor key');
  if (res.status === 404) return fault('UNAVAILABLE', 'the actor routes of auth are off');
  if (res.status === 400) return fault('INVALID', 'auth refused the request body');
  return fault('UNAVAILABLE', `auth answered ${res.status}`);
};

// The life the token states (exp - iat), read without a check: the data service checks the token.
const lifeOf = (token: string): number | undefined => {
  const payload = token.slice(4).split('.')[1] ?? '';
  try {
    const { iat, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<
      string,
      unknown
    >;
    const life = typeof iat === 'number' && typeof exp === 'number' ? exp - iat : NaN;
    return life > 0 && life <= MAX_LIFE_S ? life : undefined;
  } catch {
    return undefined;
  }
};

const isTimeout = (err: unknown) => err instanceof DOMException && err.name === 'TimeoutError';

export const actorClient = (i: ActorClientInput): ActorClient => {
  const now = i.now ?? Date.now;
  // At most one more try, on a network error only; a timeout or an answer is never tried again.
  const post = async (route: string, body: object): Promise<Response> => {
    for (let tries = 2; ;) {
      try {
        return await (i.fetch ?? fetch)(`${i.issuer}/account/${route}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [ACTOR_KEY_HEADER]: i.key },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(i.waitMs ?? WAIT_MS),
        });
      } catch (err) {
        if (isTimeout(err) || --tries === 0) throw fault('UNAVAILABLE', 'auth is not reachable');
      }
    }
  };
  const read = async (res: Response): Promise<Envelope> => {
    const body: unknown = await res.json().catch(() => ({}));
    return typeof body === 'object' && body !== null ? (body as Envelope) : {};
  };
  const checked = (user: string, run?: string) => {
    if (!ACTOR_USER.test(user))
      throw fault('INVALID', 'the user id does not follow the rule of auth');
    if (run !== undefined && !ACTOR_RUN.test(run))
      throw fault('INVALID', 'the run id does not follow the rule of auth');
  };
  return {
    mint: async (user, access, run) => {
      checked(user, run);
      const startedAt = now();
      const res = await post('actor-token', { extension: i.ext, user, access, run });
      const body = await read(res);
      if (res.status !== 201) throw refusalOf(res, body, `${i.ext}:${access}`);
      const token = body.data?.['token'];
      const life =
        typeof token === 'string' && token.startsWith('aga_') ? lifeOf(token) : undefined;
      if (typeof token !== 'string' || !life) throw fault('UNAVAILABLE', 'auth sent no token');
      return { token, expiresAt: startedAt + life * 1000, lifeMs: life * 1000 };
    },
    grant: async (user) => {
      checked(user);
      const res = await post('actor-grant', { extension: i.ext, user });
      const body = await read(res);
      if (res.status === 403 && body.error?.code === 'consent_needed')
        return { granted: false, scopes: [] };
      if (res.status !== 200) throw refusalOf(res, body, i.ext);
      const scopes = body.data?.['scopes'];
      if (!Array.isArray(scopes) || !scopes.every((s) => typeof s === 'string'))
        throw fault('UNAVAILABLE', 'auth sent no scopes');
      return { granted: scopes.length > 0, scopes };
    },
  };
};
