import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { contractBreaks } from './workflow-contract.mjs';
import { bodyOf, holdOf, moveCheckout, movePins, targetOf, titleOf } from './workflow-pins.mjs';

const shared = (file) =>
  readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8');
const DIR = '.github/workflows';
const CI = '_extension-ci.yml';
const RELEASE = '_extension-release.yml';
const [OLD, NEW, REL, NEWER] = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(40));
const SUBJECTS = { [NEW]: 'ci: use the mirror (#575)', [REL]: 'ci: own cli' };

// The kit: OLD, then NEW (ci), REL (release), NEWER; any other commit is unknown.
const git = (command, ...args) => {
  const last = args.at(-1);
  if (command === 'tag') return 'v0.30.10\nv0.30.9\n';
  if (command === 'log' && args.includes('--format=%s')) return `${SUBJECTS[last]}\n`;
  if (command === 'log') return `${last.endsWith(CI) ? NEW : REL}\n`;
  if (command === 'merge-base' && last === NEWER) return '';
  if (command === 'show' && [OLD, NEW, REL].includes(last.split(':')[0]))
    return shared(last.split('/').at(-1));
  throw new Error(`git ${command} ${args.join(' ')}`);
};
const uses = (file, sha, comment = '') =>
  `    uses: agentage/kit/.github/workflows/${file}@${sha}${comment}`;
const caller = (line) =>
  `on: push # ${OLD}\njobs:\n  ci:\n${line}\n    with:\n      publisher-check: true\n`;

it('the target is the last commit of the file, its comment one that Dependabot leaves alone', () => {
  const comment = '# master after v0.30.10 (kit #575)';
  expect(targetOf(CI, git)).toEqual({ sha: NEW, comment, pr: '575' });
  expect(targetOf(RELEASE, git).comment).toBe('# master after v0.30.10');
  expect(() => targetOf(CI, () => '')).toThrow('not in agentage/kit');
});

describe('the rewrite', () => {
  const WANTED = uses(CI, NEW, ' # master after v0.30.10 (kit #575)');

  it.each(['', ' # v0.26.0+', ' # master after v0.30.1', ' # master after v0.30.1 (own, kit #5)'])(
    'moves only the stale line, comment "%s"',
    (comment) => {
      for (const end of ['\n', '\r\n']) {
        const text = (line) => caller(line).replaceAll('\n', end);
        const { next, moves } = movePins(text(uses(CI, OLD, comment)), git);
        expect(next).toBe(text(WANTED));
        expect(moves).toMatchObject([{ file: CI, from: OLD, to: NEW, breaks: [] }]);
      }
    }
  );

  it.each([
    uses(CI, NEW, ' # any comment'),
    uses(CI, NEWER, ' # newer than the target'),
    `    # ${uses(CI, OLD)}`,
    uses('ci.yml', OLD),
    uses(CI, 'master'),
  ])('leaves "%s" as it is', (line) => {
    expect(movePins(caller(line), git)).toEqual({ next: caller(line), moves: [] });
  });

  it('holds a pin that the kit history does not have', () => {
    const { moves } = movePins(caller(uses(CI, 'e'.repeat(40))), git);
    expect(holdOf(moves)).toContain('not in the kit history');
  });
});

it('a checkout: moves the stale file, not the current one, and is then done', () => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-pin-'));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const dir = join(root, DIR);
  mkdirSync(dir, { recursive: true });
  const current = caller(uses(RELEASE, REL, ' # master after v0.30.1'));
  writeFileSync(join(dir, 'ci.yml'), caller(uses(CI, OLD)));
  writeFileSync(join(dir, 'release.yml'), current);
  const moves = moveCheckout(root, git);
  expect(moves.map(({ path }) => path)).toEqual([`${DIR}/ci.yml`]);
  expect(readFileSync(join(dir, 'release.yml'), 'utf8')).toBe(current);
  expect(titleOf(moves)).toBe('ci: move the shared workflow pin to bbbbbbbb');
  expect(holdOf(moves)).toBeNull();
  expect(bodyOf(moves)).toContain(`from ${OLD} to ${NEW} (agentage/kit#575)`);
  expect(bodyOf([{ ...moves[0], breaks: ['input x is gone'] }])).toContain('No auto-merge');
  expect(moveCheckout(root, git)).toEqual([]);
});

describe('the contract', () => {
  const file = (inputs, permissions = 'contents: read') =>
    `name: X\non:\n  workflow_call:\n    inputs:\n${inputs}\npermissions:\n  ${permissions}\n\njobs:\n  - x\n`;
  const input = (name, required, type = 'string') =>
    `      ${name}:\n        # why\n        type: ${type}\n        required: ${required}\n`;
  const one = input('one', false);
  const at = 'on.workflow_call.inputs';

  it.each([
    ['added optional input', file(one + input('two', false)), []],
    ['new description', file(`${one}        description: 'a: b'\n`), []],
    ['renamed input', file(input('two', false)), [`${at}.one was removed`]],
    ['new required input', file(one + input('two', true)), [`${at}.two.required is new: "true"`]],
    ['input now required', file(input('one', true)), [`${at}.one.required changed to "true"`]],
    ['other type', file(input('one', false, 'number')), [`${at}.one.type changed to "number"`]],
    [
      'changed and new permission',
      file(one, 'contents: write\n  id: write'),
      ['permissions.contents changed to "write"', 'permissions.id is new: "write"'],
    ],
    [
      'unknown shape',
      file(`${one}      two: { required: true }`),
      [expect.stringMatching('not comp')],
    ],
  ])('%s', (_name, next, breaks) => {
    expect(contractBreaks(file(one), next)).toEqual(breaks);
  });
});

it('pin-workflows.yml obeys the switch, and pins the others only after the examples gate', () => {
  const [first, rest] = shared('pin-workflows.yml').split('\n  consumers:\n');
  expect(first).toContain(
    "if: vars.RELEASE_AUTOMATION == 'on' && github.ref == 'refs/heads/master'"
  );
  expect(first).toContain('repo: [examples]');
  expect(first).toContain('gate.mjs "$PR" release.yml');
  expect(rest).toContain('needs: gate');
  expect(rest).toContain('repo: [host-core, host-platform, host-admin, web, project-factory]');
  expect(first).toContain(`paths:\n${[CI, RELEASE].map((f) => `      - ${DIR}/${f}\n`).join('')}`);
});
