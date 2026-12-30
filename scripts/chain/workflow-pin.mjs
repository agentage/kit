// Moves the pins of the shared extension workflows in a checkout, and opens the PR.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { run, say, warn } from '../release/run.mjs';
import { autoMergeBlocker, openPullRequest } from './pull-request.mjs';
import { bodyOf, holdOf, moveCheckout, titleOf } from './workflow-pins.mjs';

const text = { type: 'string' };
const options = { repo: text, root: text, 'dry-run': { type: 'boolean' } };
const { values } = parseArgs({ options });
const { repo, root } = values;
if (!repo || !root)
  throw new Error('usage: workflow-pin.mjs --repo <owner/name> --root <dir> [--dry-run]');

const KIT_ROOT = join(import.meta.dirname, '../..');
const gh = (args) => run('gh', args);
const kitGit = (...args) => run('git', ['-C', KIT_ROOT, ...args]);
const git = (...args) => run('git', ['-C', root, ...args]);

const moves = moveCheckout(root, kitGit);
const hold = holdOf(moves);
for (const { path, from, to, comment } of moves)
  say(`${repo}: ${path} ${from} -> ${to} ${comment}`);

if (moves.length === 0) {
  say(`${repo}: every shared workflow pin is current, no PR`);
} else if (values['dry-run']) {
  const blocker = hold ?? autoMergeBlocker(repo, gh);
  say(`${repo}: dry run, would open "${titleOf(moves)}" (auto-merge: ${blocker ?? 'yes'})`);
} else {
  const [branch, title] = ['chain/workflow-pin', titleOf(moves)];
  const push = () => {
    git('checkout', '-B', branch);
    git('commit', '-m', title, '--', ...new Set(moves.map(({ path }) => path)));
    git('push', '--force', 'origin', branch);
  };
  const url = openPullRequest({ repo, branch, title, body: bodyOf(moves), hold, gh, push, warn });
  // The gate job waits for this PR; no output means that no PR was needed.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `pr=${url}\n`);
  say(`${repo}: ${url}`);
}
