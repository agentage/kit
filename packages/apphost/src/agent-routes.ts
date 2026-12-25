import { type Router } from 'express';
import { createAgentRoutes, type RunReads } from '@agentage/extension/internal';
import { agentEntryOf, findAgentFile } from './agent-lookup.js';
import { agentRowsOf } from './agent-rows.js';
import { type AgentRuns } from './agent-runs.js';
import { appOf, ownAppOnly } from './app-header.js';
import { type Entries } from './entries.js';

// The page of an app gets the runs of its own agents only.
const runsOfApp = ({ store, notes }: AgentRuns, app?: string): RunReads => {
  if (app === undefined) return { store, notes };
  const list: RunReads['store']['list'] = async (query) => {
    const { runs, ...page } = await store.list(query);
    return { ...page, runs: runs.filter(({ agent }) => agent.startsWith(`${app}/`)) };
  };
  return { store: { ...store, list }, notes };
};

// The agents of one extension and their runs, behind the guards of every other daemon path.
export const agentRoutes = (entries: Entries, runs: AgentRuns): Router =>
  createAgentRoutes({
    agents: {
      rows: async (id) => agentRowsOf(agentEntryOf(entries, id)),
      find: async (ref) => ({ cite: (await findAgentFile(entries, ref)).found.agent?.cite }),
    },
    runner: runs.runner,
    engine: runs.engine,
    callerOf: appOf,
    runsOf: (app) => runsOfApp(runs, app),
    start: ({ ref, body, key }) => runs.start(ref, body, key),
    guard: ownAppOnly,
  });
