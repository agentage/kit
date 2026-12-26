// Writes the new versions in every file that names them (docs/release.md, "Places that name a version").
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { noteOf, PACKAGES, versionOf } from './plan.mjs';

const KIT = '@agentage/extension';
const NOTED = /^(feat|fix|perf)\b/;

const edit = (root, file, from, to) => {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${file} does not name ${from}`);
  writeFileSync(path, text.replaceAll(from, to));
};

const setPin = (root, name, to) => {
  const path = join(root, 'packages/apphost/package.json');
  const pin = new RegExp(`("${name}": ")[^"]+`, 'g');
  writeFileSync(path, readFileSync(path, 'utf8').replace(pin, `$1${to}`));
};

const writeApphost = (root, { from, to }) => {
  const [was, now] = [from, to].map((version) => `"program": { "version": "${version}" }`);
  const checks = 'packages/apphost/fixtures/check';
  for (const host of readdirSync(join(root, checks))) {
    const file = `${checks}/${host}/installation.json`;
    // old-form names no program: it must stay so.
    if (readFileSync(join(root, file), 'utf8').includes('"program"')) edit(root, file, was, now);
  }
  edit(root, 'docs/installation.md', was, now);
  for (const { carries = [] } of PACKAGES)
    for (const id of carries) setPin(root, `@agentage/${id}`, versionOf(root, id));
  setPin(root, KIT, `~${versionOf(root, 'extension')}`);
};

const notesOf = (root, { id, commits }) => {
  const notes = commits.filter(({ subject }) => NOTED.test(subject)).map(noteOf);
  if (id === 'apphost') {
    const shells = ['shell-dashboard', 'shell-docs'].map(
      (shell) => `\`@agentage/${shell}\` ${versionOf(root, shell)}`
    );
    const kit = `\`${KIT}\` ${versionOf(root, 'extension')} or later`;
    notes.push(`It carries ${shells.join(' and ')}, and needs ${kit}.`);
  }
  return notes.length > 0 ? notes : ['Internal changes only.'];
};

// Never skipped: scripts/check-bumps.mjs refuses a bump with no other change in the package.
const writeChangelog = (root, item) => {
  const path = join(root, 'packages', item.id, 'CHANGELOG.md');
  if (!existsSync(path)) writeFileSync(path, `# Changes of \`@agentage/${item.id}\`\n\n`);
  const lines = notesOf(root, item).map((note) => `- ${note}`);
  const [head, ...sections] = readFileSync(path, 'utf8').split(/^(?=## )/m);
  writeFileSync(path, [head, `## ${item.to}\n\n${lines.join('\n')}\n\n`, ...sections].join(''));
};

const LOCKED = ['version', 'dependencies', 'devDependencies', 'peerDependencies'];

// Not by npm: `npm install` removes the libc fields from the lock.
const writeLock = (root, plan) => {
  const path = join(root, 'package-lock.json');
  const lock = JSON.parse(readFileSync(path, 'utf8'));
  for (const { id } of plan) {
    const manifest = JSON.parse(readFileSync(join(root, 'packages', id, 'package.json'), 'utf8'));
    for (const key of LOCKED)
      if (manifest[key]) lock.packages[`packages/${id}`][key] = manifest[key];
  }
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
};

export const writeRelease = (root, plan) => {
  for (const { id, from, to } of plan)
    edit(root, `packages/${id}/package.json`, `"version": "${from}"`, `"version": "${to}"`);
  for (const item of plan) {
    if (item.id === 'apphost') writeApphost(root, item);
    if (item.id === 'widget') edit(root, 'packages/widget/src/host/version.ts', item.from, item.to);
    writeChangelog(root, item);
  }
  writeLock(root, plan);
};
