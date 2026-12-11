import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { chmod, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every setting that keeps a hostile repo or push harmless; each git start gets them as command-line config.
export const GIT_SETTINGS: readonly (readonly [string, string])[] = [
  ['core.hooksPath', '/dev/null'],
  ['core.symlinks', 'false'],
  ['core.fsmonitor', 'false'],
  ['core.bigFileThreshold', '1m'],
  ['core.deltaBaseCacheLimit', '16m'],
  ['core.packedGitLimit', '64m'],
  ['core.packedGitWindowSize', '1m'],
  ['pack.threads', '1'],
  ['pack.windowMemory', '16m'],
  ['receive.denyNonFastForwards', 'true'],
  ['receive.fsckObjects', 'true'],
  ['transfer.fsckObjects', 'true'],
  ['receive.unpackLimit', '1'],
  ['transfer.unpackLimit', '1'],
  ['receive.advertisePushOptions', 'false'],
  ['receive.shallowUpdate', 'false'],
  ['receive.autogc', 'false'],
  ['gc.auto', '0'],
  ['uploadpack.allowAnySHA1InWant', 'false'],
  ['uploadpack.allowReachableSHA1InWant', 'false'],
  ['uploadpack.allowTipSHA1InWant', 'false'],
  ['uploadpack.allowFilter', 'false'],
  ['uploadpack.allowRefInWant', 'false'],
  ['protocol.file.allow', 'never'],
  ['protocol.ext.allow', 'never'],
];

export type GitStart = { home: string; memoryMb: number; protocol?: string };

// Built from nothing: no variable of this process or of the request reaches git.
export const gitEnv = ({ home, protocol }: GitStart): Record<string, string> => {
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: home,
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_CONFIG_COUNT: String(GIT_SETTINGS.length),
    ...(protocol && { GIT_PROTOCOL: protocol }),
  };
  GIT_SETTINGS.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
};

// sh only sets the kernel data limit (RLIMIT_DATA) and becomes git; its script and argv are fixed.
const CAPPED = 'ulimit -d "$1" && shift && exec "$@"';

// Its own process group, so a stop reaches index-pack and pack-objects too.
export const startGit = (start: GitStart, cwd: string, args: string[]) => {
  const limit = String(start.memoryMb * 1024);
  return spawn('/bin/sh', ['-c', CAPPED, 'sh', limit, 'git', ...args], {
    cwd,
    env: gitEnv(start),
    detached: true,
  });
};

// SIGTERM first, so git removes its lock and quarantine; SIGKILL if it is still there 2 s later.
export const stopGit = (child: ChildProcessWithoutNullStreams): void => {
  const group = (signal: NodeJS.Signals) => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch {
      // The group is already gone.
    }
  };
  group('SIGTERM');
  setTimeout(() => group('SIGKILL'), 2000).unref();
};

// The output of a short git command, at most maxBytes, or undefined when it fails, says more or runs
// over ms (then it is stopped).
export const gitOutput = (
  start: GitStart,
  cwd: string,
  args: string[],
  maxBytes = 65_536,
  ms?: number
) =>
  new Promise<string | undefined>((done) => {
    const child = startGit(start, cwd, args);
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    const timer = ms && setTimeout(() => ((over = true), stopGit(child)), ms);
    child.stdin.end();
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        over = true;
        return stopGit(child);
      }
      chunks.push(chunk);
    });
    child.on('error', () => done(undefined));
    child.on('close', (code) => {
      clearTimeout(timer);
      done(
        !over && code === 0 && size <= maxBytes ? Buffer.concat(chunks).toString('utf8') : undefined
      );
    });
  });

// An empty HOME that git cannot write to, and git started the capped way: with no git, no git type.
export const prepareGit = async (memoryMb: number): Promise<GitStart | undefined> => {
  const home = await mkdtemp(join(tmpdir(), 'agentage-git-home-'));
  await chmod(home, 0o500);
  const start = { home, memoryMb };
  const version = await gitOutput(start, home, ['--version']);
  return version?.startsWith('git version ') ? start : undefined;
};
