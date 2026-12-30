import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contractBreaks } from './workflow-contract.mjs';

const DIR = '.github/workflows';
const PIN =
  /^([ \t]*uses: agentage\/kit\/\.github\/workflows\/(_extension-[\w-]+\.yml)@)([0-9a-f]{40})\b[^\r\n]*/gm;

// The pin of a shared file is the last commit that changed it. git(...args) runs in the kit.
export const targetOf = (file, git) => {
  const sha = git('log', '-1', '--format=%H', 'HEAD', '--', `${DIR}/${file}`).trim();
  if (!sha) throw new Error(`${file} is not in agentage/kit`);
  const tags = git('tag', '--merged', sha, '--list', 'v[0-9]*', '--sort=-v:refname');
  const pr = /\(#(\d+)\)$/.exec(git('log', '-1', '--format=%s', sha).trim())?.[1];
  // Never "# vX.Y.Z": Dependabot would then move the pin by itself, with no gate.
  const comment = `# master after ${tags.split('\n')[0]}${pr ? ` (kit #${pr})` : ''}`;
  return { sha, comment, pr };
};

const attempt = (action) => {
  try {
    return action();
  } catch {
    return undefined;
  }
};

// A re-run of an old workflow run must not move a newer pin back.
const isCurrent = (pin, sha, git) =>
  pin === sha || attempt(() => git('merge-base', '--is-ancestor', sha, pin)) !== undefined;

const breaksOf = (file, from, to, git) => {
  const old = attempt(() => git('show', `${from}:${DIR}/${file}`));
  if (!old) return [`the old pin ${from.slice(0, 8)} is not in the kit history`];
  return contractBreaks(old, git('show', `${to}:${DIR}/${file}`));
};

// Rewrites only the stale pin lines of one text; every other byte stays.
export const movePins = (text, git) => {
  const moves = [];
  const next = text.replace(PIN, (line, start, file, from) => {
    const { sha, comment, pr } = targetOf(file, git);
    if (isCurrent(from, sha, git)) return line;
    moves.push({ file, from, to: sha, comment, pr, breaks: breaksOf(file, from, sha, git) });
    return `${start}${sha} ${comment}`;
  });
  return { next, moves };
};

// Writes the moved files of a checkout, and returns each move with the path of its caller.
export const moveCheckout = (root, git) =>
  readdirSync(join(root, DIR))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .flatMap((name) => {
      const path = `${DIR}/${name}`;
      const { next, moves } = movePins(readFileSync(join(root, path), 'utf8'), git);
      if (moves.length > 0) writeFileSync(join(root, path), next);
      return moves.map((move) => ({ path, ...move }));
    });

export const titleOf = (moves) => {
  const shas = [...new Set(moves.map(({ to }) => to.slice(0, 8)))];
  return `ci: move the shared workflow pin to ${shas.join(', ')}`;
};

export const holdOf = (moves) => {
  const reasons = moves.flatMap(({ file, breaks }) => breaks.map((why) => `${file}: ${why}`));
  return reasons.length > 0 ? reasons.join('; ') : null;
};

const rowOf = ({ path, file, from, to, pr }) =>
  `- \`${path}\`: \`${file}\` from ${from} to ${to}${pr ? ` (agentage/kit#${pr})` : ''}\n`;

export const bodyOf = (moves) => {
  const hold = holdOf(moves);
  const why = hold ? `No auto-merge, a person must check the caller: ${hold}.\n\n` : '';
  return `${moves.map(rowOf).join('')}\n${why}Opened by \`pin-workflows.yml\` of agentage/kit (docs/release.md).`;
};
