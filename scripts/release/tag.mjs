// Starts release.yml for a merged chore(release) commit: a tag for the kit, else a dispatch.
import { fileURLToPath } from 'node:url';
import { PACKAGES, tagOf } from './plan.mjs';
import { ghHere, gitHere, orFail, REPO, say } from './run.mjs';

const TITLE = /^chore\(release\): (.+?)(?: and (\d+) more)?(?: \(#\d+\))?$/;

const bumpsOf = (git) => {
  // null: the package is new in this commit.
  const versionAt = (ref, id) => {
    try {
      return JSON.parse(git('show', `${ref}:packages/${id}/package.json`)).version;
    } catch {
      return null;
    }
  };
  return PACKAGES.map(({ id, label = id }) => ({ id, label, to: versionAt('HEAD', id) })).filter(
    ({ id, to }) => to !== versionAt('HEAD^', id)
  );
};

// A hand PR may write shell-dashboard for shell.
const checkTitle = (subject, bumps) => {
  const [, list, more = 0] = TITLE.exec(subject) ?? [];
  const names = list?.split(', ') ?? [];
  const known = bumps.filter(({ id, label, to }) =>
    [`${id} ${to}`, `${label} ${to}`].some((name) => names.includes(name))
  );
  if (known.length === names.length && names.length + Number(more) === bumps.length && list) return;
  const found = bumps.map(({ label, to }) => `${label} ${to}`).join(', ') || 'no new version';
  throw new Error(`"${subject}" does not name the new versions of its commit: ${found}`);
};

const hasTag = (git, tag) => git('tag', '--list', tag).trim() !== '';

export const main = ({ git = gitHere, gh = ghHere } = {}) => {
  const subject = git('log', '-1', '--format=%s').trim();
  if (!subject.startsWith('chore(release)')) return say(`No release commit: ${subject}`);
  const bumps = bumpsOf(git);
  checkTitle(subject, bumps);
  const waiting = bumps.map(({ id, to }) => tagOf(id, to)).filter((tag) => !hasTag(git, tag));
  if (waiting.length === 0) return say(`Every tag exists already: ${subject}`);
  const kit = bumps.find(({ id }) => id === 'extension');
  if (!kit) {
    gh(['workflow', 'run', 'release.yml', '-R', REPO, '--ref', 'master']);
    return say(`Dispatched release.yml for ${waiting.join(', ')}`);
  }
  const tag = tagOf(kit.id, kit.to);
  if (hasTag(git, tag)) return say(`${tag} exists already: run its release run again`);
  // No force: a tag that came in the meantime is never moved.
  git('push', 'origin', `HEAD:refs/tags/${tag}`);
  return say(`Pushed ${tag}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) orFail(main);
