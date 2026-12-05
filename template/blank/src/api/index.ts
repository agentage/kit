import { z } from 'zod';
import { type ApiContext } from '@agentage/extension';

// Mounted at /api/template; openapi.json is generated from these routes.
export function create({ route }: ApiContext) {
  const pong = z.object({ msg: z.string() });
  route('get', '/ping', { summary: 'Answer pong', scope: 'public', output: pong }, () => ({
    msg: 'pong',
  }));
}
