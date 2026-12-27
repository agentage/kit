// Decides which packages get a new version, from the commits since the tag of their current version.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// sources: folders whose code is in the tarball. Order = title order. carries: exact pins of apphost.
export const PACKAGES = [
  { id: 'extension', sources: ['extension', 'app', 'logs'] },
  { id: 'shell-dashboard', label: 'shell', sources: ['shell-dashboard', 'shell-core', 'app'] },
  { id: 'shell-docs', sources: ['shell-docs', 'shell-core', 'app'] },
  { id: 'apphost', sources: ['apphost'], carries: ['shell-dashboard', 'shell-docs'] },
  { id: 'widget', sources: ['widget'] },
  { id: 'identity', sources: ['identity'] },
  { id: 'data', sources: ['data'] },
];
const TITLE_MAX = 72;
const TYPE = /^(\w+)(\([^)]*\))?(!)?: (.+)$/;
const SHIPS =
  /^packages\/[^/]+\/(package\.json$|Dockerfile$|(src|config|schemas|harness|scripts)\/)/;
// apphost/scripts builds and checks the image in CI: it is in no artifact.
const LEFT_OUT = /\.(test|spec)\.|\/test-support\/|\.md$|^packages\/apphost\/scripts\//;

export const versionOf = (root, id) =>
  JSON.parse(readFileSync(join(root, 'packages', id, 'package.json'), 'utf8')).version;

export const tagOf = (id, version) =>
  id === 'extension' ? `v${version}` : `@agentage/${id}@${version}`;

const nextPatch = (version) => {
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error(`${version} is not x.y.z (a prerelease?): bump it by hand`);
  const [major, minor, patch] = version.split('.').map(Number);
  return `${major}.${minor}.${patch + 1}`;
};

const ships = ({ files }) => files.some((file) => SHIPS.test(file) && !LEFT_OUT.test(file));
// A template or chain pin is a chore: a release for it would start the chain again without end.
const isChore = ({ subject }) => {
  const [, type, scope] = TYPE.exec(subject) ?? [];
  return type === 'chore' && scope !== '(deps)';
};
const releases = (commit) => !isChore(commit) && ships(commit);

const commitsSince = (git, tag, folders, counts = releases) => {
  const paths = folders.map((folder) => `packages/${folder}`);
  const range = ['log', '--no-merges', '--name-only', `${tag}..HEAD`];
  return git(...range, '--format=%x1e%s%x1f%b%x1f', '--', ...paths)
    .split('\x1e')
    .slice(1)
    .map((entry) => entry.split('\x1f'))
    .map(([subject, body, files]) => ({ subject, body, files: files.split('\n').filter(Boolean) }))
    .filter(counts);
};

// A chore that changed shipped code is in no release: the run names it, so nobody waits for it.
export const leftOut = (root, git) =>
  PACKAGES.flatMap(({ id, sources }) =>
    commitsSince(
      git,
      tagOf(id, versionOf(root, id)),
      sources,
      (commit) => isChore(commit) && ships(commit)
    ).map(({ subject }) => `${id}: "${subject}"`)
  );

export const isBreaking = ({ subject, body }) =>
  TYPE.exec(subject)?.[3] === '!' || /^BREAKING[ -]CHANGE:/m.test(body);

// A version with no tag is not published yet: a release is in flight.
export const untagged = (root, git) =>
  PACKAGES.map(({ id }) => tagOf(id, versionOf(root, id))).filter(
    (tag) => git('tag', '--list', tag).trim() === ''
  );

export const releasePlan = (root, git) => {
  const planned = [];
  for (const { id, label = id, sources, carries = [] } of PACKAGES) {
    const from = versionOf(root, id);
    const commits = commitsSince(git, tagOf(id, from), sources);
    const carried = planned.some((other) => carries.includes(other.id));
    if (commits.length > 0 || carried)
      planned.push({ id, label, from, to: nextPatch(from), commits });
  }
  return planned;
};

// CI refuses a longer title; the kit is first, so the short form always names it.
export const releaseTitle = (plan) => {
  const names = plan.map(({ label, to }) => `${label} ${to}`);
  const full = `chore(release): ${names.join(', ')}`;
  if (full.length <= TITLE_MAX) return full;
  return `chore(release): ${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
};

// A name in code (ctx.runAs, useAppHost) keeps its first letter.
export const noteOf = ({ subject }) => {
  const text = (TYPE.exec(subject)?.[4] ?? subject).replace(/ \(#\d+\)$/, '');
  return `${text.replace(/^[a-z]+(?=[ ,:])/, (word) => word[0].toUpperCase() + word.slice(1))}.`;
};
