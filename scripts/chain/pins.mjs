import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CLI = '@agentage/cli';
const KIT = '@agentage/extension';
const COMPONENTS = '@agentage/components';
const FIELDS = ['dependencies', 'devDependencies'];
const LOCK = 'package-lock.json';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const versionOf = (range) => range.replace(/^\D+/, '');
const minorOf = (version) => version.split('.').slice(0, 2).join('.');

// factory is held on an old kit (.github/release-hold of its repo): the chain never moves it.
export const EXCLUDED = [{ repo: 'agentage/project-factory', path: 'extensions/factory' }];

// The other public packages of this repo; the kit is pinned by the cli.
export const TRAIN = ['apphost', 'identity', 'shell-dashboard', 'shell-docs', 'widget'].map(
  (id) => `@agentage/${id}`
);

export const isVersion = (text) => /^\d+\.\d+\.\d+$/.test(text ?? '');

export const isOlder = (a, b) => {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  const at = left.findIndex((part, i) => part !== right[i]);
  return at !== -1 && left[at] < right[at];
};

// The version is on npm some minutes after the publish; the kit is the one that this cli pins.
export const waitForCli = async (version, { view, sleep, tries = 30 }) => {
  for (let left = tries; left > 0; left -= 1) {
    const kit = view(`${CLI}@${version}`)?.dependencies?.[KIT];
    if (isVersion(kit) && view(`${KIT}@${kit}`)) return { cli: version, kit };
    if (left > 1) await sleep(10_000);
  }
  throw new Error(`${CLI}@${version} or its kit is not installable from npm`);
};

// The versions that must move with the kit: npm refuses components other than the exact kit peer.
export const lockstepOf = (kit, view) => {
  const published = (spec) => {
    const found = view(spec);
    if (!found) throw new Error(`${spec} is not readable from npm`);
    return found;
  };
  const peer = versionOf(published(`${KIT}@${kit}`).peerDependencies?.[COMPONENTS] ?? '');
  const train = TRAIN.map((name) => [name, published(name).version]);
  return Object.fromEntries(isVersion(peer) ? [[COMPONENTS, peer], ...train] : train);
};

// kitFloor: the template takes any patch of its kit minor, so only a new minor moves it.
// kitOnly: a cli release with no new kit moves nothing.
export const bumpManifest = (
  manifest,
  { cli, kit, lockstep = {} },
  { kitFloor = false, kitOnly = false } = {}
) => {
  const next = structuredClone(manifest);
  const exact = structuredClone(manifest);
  const set = (name, to, locked) => {
    let moved = false;
    for (const field of FIELDS) {
      const old = next[field]?.[name];
      if (!old || !/^[\^~]?\d/.test(old)) continue;
      exact[field][name] = isOlder(versionOf(old), locked) ? locked : versionOf(old);
      if (!isOlder(versionOf(old), to)) continue;
      next[field][name] = old.replace(/\d.*$/, to);
      moved = true;
    }
    return moved;
  };
  const cliMoved = set(CLI, cli, cli);
  const kitMoved = set(KIT, kitFloor ? `${minorOf(kit)}.0` : kit, kit);
  for (const [name, to] of Object.entries(lockstep)) set(name, to, to);
  // An engine floor on a patch of the same minor is a choice of the extension: it stays.
  const engine = next.engines?.agentage;
  if (kitMoved && engine && minorOf(versionOf(engine)) !== minorOf(kit))
    next.engines.agentage = exact.engines.agentage = `^${minorOf(kit)}`;
  return kitMoved || (cliMoved && !kitOnly) ? { next, exact } : null;
};

export const foldersOf = (root, path) =>
  existsSync(join(root, path, 'package.json'))
    ? [path]
    : readdirSync(join(root, path))
        .map((id) => join(path, id))
        .filter((dir) => existsSync(join(root, dir, 'package.json')))
        .sort();

// Returns the changed files. install(dir) refreshes only the lock file.
export const bumpFolders = (root, path, wanted, install, { repo, kitOnly } = {}) => {
  const skipped = EXCLUDED.filter((entry) => entry.repo === repo).map((entry) => entry.path);
  const folders = foldersOf(root, path).filter((folder) => !skipped.includes(folder));
  return folders.flatMap((folder) => {
    const dir = join(root, folder);
    const manifest = join(dir, 'package.json');
    const options = { kitFloor: path === 'template', kitOnly };
    const bumped = bumpManifest(read(manifest), wanted, options);
    if (!bumped) return [];
    // The lock is made on exact pins first: a range takes a newer version when npm has one.
    for (const pkg of [bumped.exact, bumped.next]) {
      write(manifest, pkg);
      install(dir);
    }
    const locked = read(join(dir, LOCK)).packages[`node_modules/${CLI}`]?.version;
    const pinned = FIELDS.map((field) => bumped.exact[field]?.[CLI]).find(Boolean);
    if (locked !== pinned) throw new Error(`${folder}: the lock has cli ${locked}, not ${pinned}`);
    return [join(folder, 'package.json'), join(folder, LOCK)];
  });
};
