import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { ACTOR_KEY_HEADER, ACTOR_RUN, ACTOR_USER } from '../../auth/actor-client.js';

// The actor routes of auth on the dev issuer of `up`, with the same bodies and answers (auth docs/tokens.md).
export interface DevActor {
  ext: string;
  key: string;
  // { "*": [scopes of every user], "<sub>": [scopes of that user] }; [] removes a grant. Read on each call.
  grantsFile: string;
}

export const DEV_ACTOR_ENV = {
  ext: 'AGENTAGE_DEV_ACTOR_EXT',
  keyFile: 'AGENTAGE_DEV_ACTOR_KEY_FILE',
  grantsFile: 'AGENTAGE_DEV_GRANTS_FILE',
} as const;

type Answer = { status: number; body: unknown };
type Mint = (
  sub: string,
  scope: string,
  act: { sub: string; run: string }
) => { token: string; expiresAt: string };

const CheckSchema = z.strictObject({
  extension: z.string().max(64),
  user: z.string().regex(ACTOR_USER),
});
const MintSchema = CheckSchema.extend({
  access: z.enum(['read', 'write']),
  run: z.string().regex(ACTOR_RUN),
});

const refuse = (status: number, code: string, message: string): Answer => ({
  status,
  body: { success: false, error: { code, message } },
});
const CONSENT = refuse(403, 'consent_needed', 'The user has not granted this extension');

const sameKey = (a: string, b: unknown) =>
  typeof b === 'string' &&
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

const grantsOf = async (file: string, user: string): Promise<string[]> => {
  const all = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  const own = Object.hasOwn(all, user) ? all[user] : all['*'];
  return Array.isArray(own) ? own.filter((s): s is string => typeof s === 'string') : [];
};

// The key, the extension of the key, the body, then the grant of the user: as auth checks them.
export const actorAnswer = async (
  actor: DevActor,
  route: 'actor-token' | 'actor-grant',
  key: unknown,
  body: unknown,
  mint: Mint
): Promise<Answer> => {
  if (!sameKey(actor.key, key)) return refuse(401, 'UNAUTHORIZED', 'Unknown actor key');
  const parsed = (route === 'actor-token' ? MintSchema : CheckSchema).safeParse(body);
  if (!parsed.success) return refuse(400, 'INVALID_INPUT', 'bad body');
  const { extension, user } = parsed.data;
  if (extension !== actor.ext)
    return refuse(403, 'FORBIDDEN', 'The key does not act for this extension');
  const granted = await grantsOf(actor.grantsFile, user).catch(() => null);
  if (!granted) return refuse(503, 'AUTH_UNAVAILABLE', `${actor.grantsFile} cannot be read`);
  const scopes = granted.filter((s) => s.startsWith(`${extension}:`));
  if (route === 'actor-grant')
    return scopes.length
      ? { status: 200, body: { success: true, data: { granted: true, scopes } } }
      : CONSENT;
  const { access, run } = parsed.data as z.infer<typeof MintSchema>;
  const scope = `${extension}:${access}`;
  if (!scopes.includes(scope)) return CONSENT;
  const { token, expiresAt } = mint(user, scope, { sub: `ext:${extension}`, run });
  const data = { token, extension, scopes: [scope], expiresAt };
  return { status: 201, body: { success: true, data } };
};

export const actorKeyHeader = ACTOR_KEY_HEADER;

// The actor routes when `up` gives the issuer the key of a granted worker and the grants file.
export const devActorFromEnv = (env: NodeJS.ProcessEnv): DevActor | undefined => {
  const [ext, keyFile, grantsFile] = [
    env[DEV_ACTOR_ENV.ext],
    env[DEV_ACTOR_ENV.keyFile],
    env[DEV_ACTOR_ENV.grantsFile],
  ];
  if (!ext || !keyFile || !grantsFile) return undefined;
  return { ext, key: readFileSync(keyFile, 'utf8').trim(), grantsFile };
};
export const newActorKey = (): string => randomBytes(32).toString('hex');
