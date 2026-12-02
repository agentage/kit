import { type Express, type RequestHandler } from 'express';
import { ok } from '@agentage/extension/internal';
import { type Entries } from './entries.js';
import { type Pending } from './pending.js';
import { type ShellEvents } from './shell-events.js';
import { type SupervisorDeps } from './supervisor.js';
import { listValues } from './values-read.js';
import { patchValues } from './values-write.js';

type Queued = <T>(what: Omit<Pending, 'since'>, fn: () => Promise<T>) => Promise<T>;

interface ValuesAt {
  deps: SupervisorDeps;
  entries: Entries;
  queued: Queued;
  events: ShellEvents;
}

const ownerOf = (query: unknown): string | undefined => {
  const owner = (query as Record<string, unknown>)['owner'];
  return typeof owner === 'string' && owner ? owner : undefined;
};

// D125.8, the value API of `agentage config`: list, and set or unset qualified keys (host token).
export const valuesRoutes = (app: Express, json: RequestHandler, at: ValuesAt): void => {
  app.get('/host/values', async ({ query }, res) => {
    res.json(ok(await listValues(at.deps.configDir, at.entries, ownerOf(query))));
  });
  app.patch('/host/values', json, async ({ body }, res) => {
    const done = await at.queued({ op: 'update' }, () => patchValues(at.deps, at.entries, body));
    at.events.send('extensions', { op: 'update' });
    res.json(ok(done));
  });
};
