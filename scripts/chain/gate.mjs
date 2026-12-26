// Ends red unless the given chain PR merges: the other consumers build on a proven pin.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { waitForMerge } from './pull-request.mjs';

const [url] = process.argv.slice(2);
if (!url) throw new Error('usage: gate.mjs <pull request url>');

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });
const result = await waitForMerge(url, { gh, sleep });
if (result !== 'merged') {
  const why = result === 'closed' ? 'was closed with no merge' : 'did not merge in 30 minutes';
  console.log(`::error::${url} ${why}: no PR in the other repos`);
  process.exit(1);
}
console.log(`${url} is merged: the other repos start`);
