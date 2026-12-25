import { fail, MCP_PATH } from '@agentage/extension/internal';
import { hashOf, type Toll } from '../auth-exchange.js';
import { type CloudRequest } from '../cloud-credentials.js';
import { claimsOf } from '../cloud-ingest.js';
import { type CloudSession } from '../cloud-session.js';
import { bearerAt, refusedWith, tokenOf as tokenIn } from '../cloud-swap.js';

export interface GatewayCaller {
  // The hash of the credential: what is kept for one caller has it in its key.
  key: string;
  // The subject that the first token of auth names; undefined before it.
  sub(): string | undefined;
  // The bare token of one source; undefined: this caller may not use it. Throws a 401, 429 or 503.
  tokenOf(id: string): Promise<string | undefined>;
}

// The address limit, the own budget of the router, or a 429 of auth.
export const isLimit = (err: unknown): boolean =>
  (err as { code?: unknown } | undefined)?.code === 'RATE_LIMITED';

const limitedAs = (err: unknown) => {
  const { retryAfter } = err as { retryAfter: number };
  return fail('RATE_LIMITED', 'Too many sign-in checks. Try again later.', { retryAfter });
};

// A refusal names the merged endpoint: the swap names the one of a source.
export const callerOf = (
  session: Pick<CloudSession, 'forward'>,
  own: string,
  req: CloudRequest
): GatewayCaller => {
  const challenge = bearerAt(own, MCP_PATH);
  const { authorization = '' } = req.headers;
  // The token alone, as the swap reads it: one credential has one key, however its scheme is written.
  const [token = authorization] = tokenIn(authorization) ?? [];
  const toll: Toll = {};
  let sub: string | undefined;
  const tokenOf = async (id: string) => {
    if (!authorization) throw refusedWith(challenge, 'Missing token');
    try {
      const swapped = await session.forward(req, { id, part: 'mcp', toll });
      const minted = swapped.authorization?.replace(/^Bearer /, '');
      const named = claimsOf(minted ?? '').sub;
      if (typeof named === 'string') sub ??= named;
      return minted;
    } catch (err) {
      const { code } = err as { code?: unknown };
      if (code === 'FORBIDDEN') return undefined;
      if (isLimit(err)) throw limitedAs(err);
      throw code === 'UNAUTHORIZED' ? refusedWith(challenge) : err;
    }
  };
  return { key: hashOf({ authorization: token }), sub: () => sub, tokenOf };
};
