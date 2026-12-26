// Pins one cli version (and the kit that it pins) in a checkout, and opens the PR.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { bumpFolders, isVersion, waitForCli } from './pins.mjs';
import { autoMergeBlocker, openPullRequest } from './pull-request.mjs';

const text = { type: 'string' };
const bool = { type: 'boolean' };
const flags = { repo: text, root: text, path: text, cli: text, 'dry-run': bool, 'kit-only': bool };
const { values } = parseArgs({ options: flags });
const { repo, root, path, cli } = values;
if (!repo || !root || !path || !isVersion(cli))
  throw new Error('usage: pin.mjs --repo <owner/name> --root <dir> --path <dir> --cli <x.y.z>');

const run = (file, args, options = {}) =>
  execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
const gh = (args) => run('gh', args);
const git = (...args) => run('git', ['-C', root, ...args]);
const say = (line) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
};
const warn = (line) => {
  console.log(`::warning::${line}`);
  say(line);
};

// The dependencies of a published version, or undefined while npm does not have it.
const view = (spec) => {
  try {
    const args = ['view', spec, 'version', 'dependencies', '--json', '--prefer-online'];
    return JSON.parse(run('npm', args, { stdio: ['ignore', 'pipe', 'ignore'] })).dependencies ?? {};
  } catch {
    return undefined;
  }
};
const LOCK_ONLY = ['install', '--package-lock-only', '--ignore-scripts', '--no-audit'];
const install = (cwd) => run('npm', LOCK_ONLY, { cwd });

const wanted = await waitForCli(cli, { view, sleep });
const kitOnly = values['kit-only'];
const files = bumpFolders(root, path, wanted, install, { repo, kitOnly });
const title =
  path === 'template'
    ? `chore(template): pin cli ${cli}`
    : `chore(deps): kit ${wanted.kit} and cli ${cli}`;

if (files.length === 0) {
  const pin = kitOnly ? `kit ${wanted.kit}` : `cli ${cli}`;
  say(`${repo}: already on ${pin} or newer, no PR`);
} else if (values['dry-run']) {
  console.log(git('diff', '--stat'), git('diff', '--', '*package.json'));
  const blocker = autoMergeBlocker(repo, gh);
  say(`${repo}: dry run, would open "${title}" (auto-merge: ${blocker ?? 'yes'})`);
} else {
  // A PR in the kit runs against the examples branch of the same name, so each repo has its own.
  const branch = `chain/pin-${repo.split('/')[1]}`;
  const push = () => {
    git('checkout', '-B', branch);
    git('add', '--', ...files);
    git('commit', '-m', title);
    git('push', '--force', 'origin', branch);
  };
  const body = `Pins @agentage/cli ${cli}, which carries @agentage/extension ${wanted.kit}.\n\nOpened by the Chain workflow of agentage/kit (docs/release.md).`;
  const url = openPullRequest({ repo, branch, title, body, gh, push, warn });
  // The gate job waits for this PR; no output means that no PR was needed.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `pr=${url}\n`);
  say(`${repo}: ${url}`);
}
