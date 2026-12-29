import {
  type Implementation,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type ServerOptions,
} from '@modelcontextprotocol/server';
import { type Log, messageOf } from '../log/log.js';

const REASON_CHARS = 300;

export const invalidParams = (text: string) =>
  new ProtocolError(ProtocolErrorCode.InvalidParams, text);

// The SDK answers params that fail its schema with -32603 and the text of the validator.
// The callbacks throw a ProtocolError only, so any other error is a refusal of the params.
export class GatewayServer extends Server {
  constructor(
    info: Implementation,
    options: ServerOptions,
    private readonly log: Log,
    private readonly fields: () => Record<string, unknown>
  ) {
    super(info, options);
  }

  protected override _wrapHandler(...[method, handler]: Parameters<Server['_wrapHandler']>) {
    const inner = super._wrapHandler(method, handler);
    return async (...args: Parameters<typeof inner>) => {
      try {
        return await inner(...args);
      } catch (err) {
        if (err instanceof ProtocolError) throw err;
        const reason = messageOf(err).slice(0, REASON_CHARS);
        this.log.warn('mcp request refused', { ...this.fields(), reason, method });
        throw invalidParams(`Invalid params for ${method}`);
      }
    };
  }
}
