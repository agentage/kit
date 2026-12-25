import { MCP_PATH } from '@agentage/extension/internal';
import { hashOf } from '../auth-exchange.js';
import { type CloudRequest } from '../cloud-credentials.js';
import { type CloudSession } from '../cloud-session.js';
import { bearerAt, refusedWith } from '../cloud-swap.js';

export interface GatewayCaller {
  // The hash of the credential: what is kept for one caller has it in its key.
  key: string;
  // The bare token of one source; undefined: this caller may not use it. Throws a 401, 429 or 503.
  tokenOf(id: string): Promise<string | undefined>;
}

// A refusal names the merged endpoint: the swap names the one of a source.
export const callerOf = (
  session: Pick<CloudSession, 'forward'>,
  own: string,
  req: CloudRequest
): GatewayCaller => {
  const challenge = bearerAt(own, MCP_PATH);
  const { authorization = '' } = req.headers;
  const tokenOf = async (id: string) => {
    if (!authorization) throw refusedWith(challenge, 'Missing token');
    try {
      const swapped = await session.forward(req, { id, part: 'mcp' });
      return swapped.authorization?.replace(/^Bearer /, '');
    } catch (err) {
      const { code } = err as { code?: unknown };
      if (code === 'FORBIDDEN') return undefined;
      throw code === 'UNAUTHORIZED' ? refusedWith(challenge) : err;
    }
  };
  return { key: hashOf({ authorization }), tokenOf };
};
