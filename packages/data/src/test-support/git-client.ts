import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEYS } from './fixture.js';

export type GitResult = { code: number; out: string; err: string };

// A real git client with no user config; async, since the server runs in this process.
const ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: mkdtempSync(join(tmpdir(), 'git-client-')),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};

export const git = (cwd: string, args: string[]) =>
  new Promise<GitResult>((done) => {
    const options = { cwd, env: ENV, maxBuffer: 16 * 2 ** 20 };
    execFile(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      options,
      (e, out, err) => done({ code: e ? Number(e.code ?? 1) : 0, out, err })
    );
  });

// The two identities as extra headers; never in the URL.
export const auth = (token: string, key = KEYS.notes.service) => [
  '-c',
  `http.extraHeader=x-agentage-service: ${key}`,
  '-c',
  `http.extraHeader=authorization: ${token}`,
];

// A work tree with `count` commits on main, the last one with a file of `bytes` random bytes.
export const workTree = async (count = 1, bytes = 10) => {
  const dir = mkdtempSync(join(tmpdir(), 'git-work-'));
  await git(dir, ['init', '-q', '-b', 'main']);
  for (let i = 0; i < count; i++) {
    writeFileSync(join(dir, `f${i}.txt`), `commit ${i}\n`);
    if (i === count - 1) writeFileSync(join(dir, 'blob.bin'), randomBytes(bytes));
    await git(dir, ['add', '.']);
    await git(dir, ['commit', '-qm', `c${i}`]);
  }
  return dir;
};

export const head = async (dir: string) => (await git(dir, ['rev-parse', 'HEAD'])).out.trim();
