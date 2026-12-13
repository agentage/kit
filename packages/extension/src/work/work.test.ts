import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext } from '../context/test-context.js';
import { WORK_DIR_ENV, workOf, workPath, workPathIn } from './work.js';

let base: string;
let root: string;
let outside: string;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'work-')));
  root = join(base, 'root');
  outside = join(base, 'outside');
  await mkdir(join(root, 'u1'), { recursive: true });
  await mkdir(outside);
  await symlink(outside, join(root, 'out'));
  await symlink(join(root, 'u1'), join(root, 'in'));
  await symlink(join(outside, 'later'), join(root, 'dangling'));
  await writeFile(join(root, 'file'), 'x');
  await writeFile(join(outside, 'secret'), 'x');
  await symlink(join(outside, 'secret'), join(root, 'to-file'));
});
afterAll(() => rm(base, { recursive: true, force: true }));
beforeEach(() => void delete process.env[WORK_DIR_ENV]);
afterEach(() => void delete process.env[WORK_DIR_ENV]);

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return 'none';
};

describe('workPathIn', () => {
  it('joins segments under the root, existing or not', () => {
    expect(workPathIn(root, [])).toBe(root);
    expect(workPathIn(root, ['u1', 'git', 'r42'])).toBe(join(root, 'u1', 'git', 'r42'));
  });

  it('refuses a segment outside the folder name rule', () => {
    for (const bad of ['..', '.', '', 'a/b', '.git', 'repo.git', '-a', 'a b', 'x'.repeat(65)])
      expect(
        codeOf(() => workPathIn(root, ['u1', bad])),
        bad
      ).toBe('VALIDATION_ERROR');
  });

  it('refuses a link that leads out of the root, and takes one that stays in', () => {
    expect(codeOf(() => workPathIn(root, ['out']))).toBe('FORBIDDEN');
    expect(codeOf(() => workPathIn(root, ['out', 'deeper', 'x']))).toBe('FORBIDDEN');
    expect(codeOf(() => workPathIn(root, ['dangling', 'x']))).toBe('FORBIDDEN');
    expect(workPathIn(root, ['in', 'x'])).toBe(join(root, 'in', 'x'));
  });

  it('takes a root that is a link and gives its real path', async () => {
    const link = join(base, 'root-link');
    await symlink(root, link);
    expect(workPathIn(link, ['u1'])).toBe(join(root, 'u1'));
  });

  it('is UNAVAILABLE with no root or a root that does not exist', () => {
    expect(codeOf(() => workPathIn(undefined, ['a']))).toBe('UNAVAILABLE');
    expect(codeOf(() => workPathIn('', ['a']))).toBe('UNAVAILABLE');
    expect(codeOf(() => workPathIn(join(base, 'gone'), ['a']))).toBe('UNAVAILABLE');
    expect(codeOf(() => workPathIn(join(root, 'file'), ['a']))).toBe('UNAVAILABLE');
  });

  it('is CONFLICT when a part of the path is a file', () => {
    expect(codeOf(() => workPathIn(root, ['file', 'x']))).toBe('CONFLICT');
    expect(codeOf(() => workPathIn(root, ['file', 'x', 'y']))).toBe('CONFLICT');
    expect(workPathIn(root, ['file'])).toBe(join(root, 'file'));
  });

  it('is FORBIDDEN, not CONFLICT, for a link to a file outside', () => {
    expect(codeOf(() => workPathIn(root, ['to-file']))).toBe('FORBIDDEN');
    expect(codeOf(() => workPathIn(root, ['to-file', 'x']))).toBe('FORBIDDEN');
  });
});

describe('workPath', () => {
  it('reads AGENTAGE_WORK_DIR at each call', () => {
    expect(codeOf(() => workPath('a'))).toBe('UNAVAILABLE');
    process.env[WORK_DIR_ENV] = root;
    expect(workPath('u1', 'work')).toBe(join(root, 'u1', 'work'));
  });
});

describe('ctx.work', () => {
  it('gives root and path in the worker part', () => {
    const work = workOf('worker', root);
    expect(work.root).toBe(root);
    expect(work.path('u1')).toBe(join(root, 'u1'));
  });

  it('throws FORBIDDEN in any other part', () => {
    for (const part of ['api', 'mcp', 'pages']) {
      const work = workOf(part, root);
      expect(codeOf(() => work.root)).toBe('FORBIDDEN');
      expect(codeOf(() => work.path('u1'))).toBe('FORBIDDEN');
    }
  });

  it('is in the test context, with workDir or the env', () => {
    const ctx = createTestContext({ extension: { part: 'worker' }, workDir: root });
    expect(ctx.work.path('u1')).toBe(join(root, 'u1'));
    process.env[WORK_DIR_ENV] = root;
    expect(createTestContext({ extension: { part: 'worker' } }).work.root).toBe(root);
    expect(codeOf(() => createTestContext().work.root)).toBe('FORBIDDEN');
  });
});
