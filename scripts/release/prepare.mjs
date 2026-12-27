// Opens the chore(release) PR of the changed packages, or says why there is none (docs/release.md).
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openPullRequest } from '../chain/pull-request.mjs';
import { isBreaking, leftOut, releasePlan, releaseTitle, untagged } from './plan.mjs';
import { ghHere, gitHere, orFail, REPO, run, say, warn } from './run.mjs';
import { writeRelease } from './write.mjs';

const options = { bump: { type: 'string', default: 'auto' }, 'dry-run': { type: 'boolean' } };
const DAY = 24 * 3_600_000;

const openRelease = (gh) =>
  JSON.parse(gh(['api', `repos/${REPO}/pulls?state=open&per_page=100`])).find(({ title }) =>
    title.startsWith('chore(release)')
  );

// The commit that set the current version of the package of this tag.
const mergedAt = (git, tag) => {
  const [, id = 'extension', version] = /^(?:@agentage\/(.+)@|v)(.+)$/.exec(tag);
  const search = ['-S', `"version": "${version}"`, '--', `packages/${id}/package.json`];
  return git('log', '-1', '--format=%cI', ...search).trim();
};

// A skip is green, so a release that is stuck for a day must be red.
const skip = (reason, since, { now, dryRun }) => {
  if (!dryRun && !(now - Date.parse(since) <= DAY))
    throw new Error(`The release is stuck for more than 24 hours: ${reason}`);
  return say(`No release: ${reason}`);
};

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

export const main = (values, deps = {}) => {
  const { root = '.', git = gitHere, gh = ghHere, open = openPr, now = Date.now() } = deps;
  const mode = { now, dryRun: values['dry-run'] };
  if (!['auto', 'patch'].includes(values.bump)) throw new Error('--bump is auto or patch');
  const pending = openRelease(gh);
  if (pending) return skip(`${pending.html_url} is open`, pending.created_at, mode);
  const missing = untagged(root, git);
  if (missing.length > 0) {
    const [oldest] = missing.map((tag) => mergedAt(git, tag)).sort();
    return skip(`no tag yet: ${missing.join(', ')}`, oldest, mode);
  }
  const plan = releasePlan(root, git);
  for (const line of leftOut(root, git))
    warn(`Not released, a chore commit changed shipped code of ${line}: use fix or feat`);
  if (plan.length === 0) return say('No release: no published file changed');
  const breaking = plan.flatMap(({ commits }) => commits).find(isBreaking);
  if (breaking && values.bump === 'auto')
    throw new Error(`"${breaking.subject}" is breaking: open a minor by hand, or use --bump patch`);
  const title = releaseTitle(plan);
  if (values['dry-run']) return say(`Dry run, would open "${title}"\n\n${bodyOf(plan)}`);
  return open(plan, title);
};

if (process.argv[1] === fileURLToPath(import.meta.url))
  orFail(() => main(parseArgs({ options }).values));
