import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gitOutput, prepareGit, type GitStart } from './git-process.js';

let start: GitStart;
// Git commands through an alias, which runs a shell command. SLOW takes two seconds. BG exits at once with
// 0, and a child of it holds the output of git for half a second more.
const SLOW = ['-c', 'alias.slow=!sleep 2', 'slow'];
const BG = ['-c', 'alias.bg=!sleep 0.5 &', 'bg'];
const made: string[] = [];
const dir = () => {
  const path = mkdtempSync(join(tmpdir(), 'git-output-'));
  made.push(path);
  return path;
};

beforeAll(async () => {
  start = (await prepareGit(64))!;
});
afterAll(() => {
  for (const path of made) rmSync(path, { recursive: true, force: true });
  // The home of git is read only, so that git cannot write in it.
  chmodSync(start.home, 0o700);
  rmSync(start.home, { recursive: true, force: true });
});

describe('the time cap of a short git command', () => {
  it('stops a command that runs over the cap and answers undefined', async () => {
    const began = Date.now();
    expect(await gitOutput(start, dir(), SLOW, 4096, 100)).toBeUndefined();
    // Two seconds of sleep under a cap of 0.1 s: the bound leaves a loaded runner fifteen times the cap.
    expect(Date.now() - began).toBeLessThan(1500);
  });

  it('answers undefined when the cap is over, also when git exited 0 and a child holds its output', async () => {
    expect(await gitOutput(start, dir(), BG, 4096, 100)).toBeUndefined();
  });

  it('changes nothing under the cap', async () => {
    expect(await gitOutput(start, dir(), ['--version'])).toMatch(/^git version /);
    expect(await gitOutput(start, dir(), BG, 4096, 10_000)).toBe('');
  });
});
