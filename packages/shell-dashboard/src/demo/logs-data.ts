import type { LogLine } from '@agentage/components/log-view';

const T0 = Date.UTC(2026, 11, 10, 9, 0, 0);
const ROWS: [string, string, string][] = [
  ['info', 'memory', 'GET /api/memory/notes 200 12ms'],
  ['info', 'memory', 'sync pulled 12 notes from cloud'],
  ['debug', 'logs', 'retention sweep removed 0 rows'],
  ['warn', 'market', 'catalog answered in 2.4s'],
  ['info', 'factory', 'job nightly-build started'],
  ['info', 'factory', 'step 1 checkout done'],
  ['info', 'factory', 'step 2 install done'],
  ['error', 'factory', 'step 3 test failed: 2 of 118 cases red'],
  ['info', 'cloud', 'host core.agentage.io healthy'],
  ['info', 'memory', 'POST /mcp memory__search 200 31ms'],
  ['info', 'account', 'token minted for cli'],
  ['warn', 'memory', 'note people/team.md has no tags'],
  ['info', 'logs', 'stream opened by shell'],
  ['info', 'memory', 'GET /api/memory/notes/work/tasks/plan.md 200 4ms'],
];

export const DEMO_LOGS: LogLine[] = ROWS.map(([level, source, message], i) => ({
  id: String(i),
  time: T0 + i * 47_000,
  level,
  source,
  message,
}));
