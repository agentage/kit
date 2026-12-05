import { type McpContext } from '@agentage/extension';
import { z } from 'zod';

// The kit serves this tool as {id}_ping on POST /mcp.
export function create({ tool }: McpContext) {
  const output = z.object({ msg: z.string() });
  tool('ping', { description: 'Answer pong', scope: 'read', input: z.object({}), output }, () => ({
    msg: 'pong',
  }));
}
