// Opens the chore(release) PR of the changed packages, or says why there is none (docs/release.md).
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openPullRequest } from '../chain/pull-request.mjs';
import { isBreaking, releasePlan, releaseTitle, untagged } from './plan.mjs';
import { writeRelease } from './write.mjs';

const REPO = 'agentage/kit';
const options = { bump: { type: 'string', default: 'auto' }, 'dry-run': { type: 'boolean' } };
const run = (file, args) =>
  execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const gitHere = (...args) => run('git', args);
const ghHere = (args) => run('gh', args);
const say = (line) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  return line;
};
const warn = (line) => say(`::warning::${line}`);

const openRelease = (gh) =>
  JSON.parse(gh(['api', `repos/${REPO}/pulls?state=open&per_page=100`])).find(({ title }) =>
    title.startsWith('chore(release)')
  )?.html_url;

const bodyOf = (plan) => {
  const parts = plan.map(({ id, from, to, commits }) => {
    const lines = commits.map(({ subject }) => `- ${subject}`);
    if (lines.length === 0) lines.push('- carries the new shell');
    return `\`@agentage/${id}\` ${from} to ${to}:\n\n${lines.join('\n')}`;
  });
  return `${parts.join('\n\n')}\n\nOpened by the Prepare Release workflow (docs/release.md).`;
};

const openPr = (plan, title) => {
  writeRelease('.', plan);
  run('npx', ['prettier', '--write', ...plan.map(({ id }) => `packages/${id}/CHANGELOG.md`)]);
  const branch = `release/${plan[0].id}-${plan[0].to}`;
  const push = () => {
    gitHere('checkout', '-B', branch);
    gitHere('add', '--all');
    gitHere('commit', '-m', title);
    gitHere('push', '--force', 'origin', branch);
  };
  const body = bodyOf(plan);
  return say(openPullRequest({ repo: REPO, branch, title, body, gh: ghHere, push, warn }));
};

export const main = (values, { root = '.', git = gitHere, gh = ghHere, open = openPr } = {}) => {
  if (!['auto', 'patch'].includes(values.bump)) throw new Error('--bump is auto or patch');
  const pending = openRelease(gh);
  if (pending) return say(`No release: ${pending} is open`);
  const missing = untagged(root, git);
  if (missing.length > 0) return say(`No release: ${missing.join(', ')} is not published yet`);
  const plan = releasePlan(root, git);
  if (plan.length === 0) return say('No release: no published file changed');
  const breaking = plan.flatMap(({ commits }) => commits).find(isBreaking);
  if (breaking && values.bump === 'auto')
    throw new Error(`"${breaking.subject}" is breaking: open a minor by hand, or use --bump patch`);
  const title = releaseTitle(plan);
  if (values['dry-run']) return say(`Dry run, would open "${title}"\n\n${bodyOf(plan)}`);
  return open(plan, title);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main(parseArgs({ options }).values);
