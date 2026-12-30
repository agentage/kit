// Ends red unless the given chain PR merges: the other consumers build on a proven pin.
// With a workflow file, its run on the merge commit must also end green.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { waitForMerge, waitForRun } from './pull-request.mjs';

const [url, workflow] = process.argv.slice(2);
if (!url) throw new Error('usage: gate.mjs <pull request url> [workflow file]');

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });
const result = await waitForMerge(url, { gh, sleep });
if (result !== 'merged') {
  const why = result === 'closed' ? 'was closed with no merge' : 'did not merge in 30 minutes';
  console.log(`::error::${url} ${why}: no PR in the other repos`);
  process.exit(1);
}
const release = workflow ? await waitForRun(url, workflow, { gh, sleep }) : 'success';
if (release !== 'success') {
  console.log(`::error::${workflow} on the merge of ${url}: ${release}, no PR in the other repos`);
  process.exit(1);
}
console.log(`${url} is merged: the other repos start`);
