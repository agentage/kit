import type { LogLine } from '@agentage/components/log-view';

// Seconds before page load, oldest first: an uneven spread over the last three hours.
const ROWS: [number, string, string, string][] = [
  [10_480, 'info', 'memory', 'GET /api/memory/notes 200 12ms'],
  [9_310, 'info', 'memory', 'sync pulled 12 notes from cloud'],
  [8_905, 'debug', 'logs', 'retention sweep removed 0 rows'],
  [6_122, 'warn', 'market', 'catalog answered in 2.4s'],
  [3_640, 'info', 'factory', 'job nightly-build started'],
  [3_598, 'info', 'factory', 'step 1 checkout done'],
  [3_411, 'info', 'factory', 'step 2 install done'],
  [3_027, 'error', 'factory', 'step 3 test failed: 2 of 118 cases red'],
  [1_804, 'info', 'cloud', 'host core.agentage.io healthy'],
  [962, 'info', 'memory', 'POST /mcp memory__search 200 31ms'],
  [540, 'info', 'account', 'token minted for cli'],
  [212, 'warn', 'memory', 'note people/team.md has no tags'],
  [74, 'info', 'logs', 'stream opened by shell'],
  [9, 'info', 'memory', 'GET /api/memory/notes/work/tasks/plan.md 200 4ms'],
];

const NOW = Date.now();

export const DEMO_LOGS: LogLine[] = ROWS.map(([ago, level, source, message], i) => ({
  id: String(i),
  time: NOW - ago * 1000,
  level,
  source,
  message,
}));
