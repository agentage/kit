import { type ChildProcessWithoutNullStreams } from 'node:child_process';
import { type Readable } from 'node:stream';
import { type Response } from 'express';
import { type Log } from '@agentage/extension/internal';
import { type GitStart, startGit, stopGit } from './git-process.js';
import { failOf } from './sql-route.js';

// The wall-clock time of one git process, the body included (spec 3.5 names none for git).
export const GIT_MS = 300_000;

export type GitCall = { res: Response; start: GitStart; repo: string; log: Log; ms?: number };
export type GitOut = { type: string; prefix?: Buffer; input?: Readable; head?: Buffer };

const stderrOf = (child: ChildProcessWithoutNullStreams) => {
  let text = '';
  child.stderr.on('data', (chunk: Buffer) => {
    if (text.length < 2000) text += chunk.toString('utf8');
  });
  return () => text.slice(0, 2000);
};

// Headers go out with the first byte of git: a git that fails before it answers is an error reply.
const answer = (res: Response, child: ChildProcessWithoutNullStreams, out: GitOut) => {
  let sent = false;
  child.stdout.once('data', () => {
    sent = true;
    res.status(200).set({ 'Content-Type': out.type, 'Cache-Control': 'no-cache, max-age=0' });
    if (out.prefix) res.write(out.prefix);
  });
  child.stdout.pipe(res, { end: false });
  return () => sent;
};

// Every stream has an error handler: an EPIPE from a git that stopped reading never ends the service.
const feed = (child: ChildProcessWithoutNullStreams, out: GitOut, failed: (e: unknown) => void) => {
  child.stdin.on('error', () => undefined);
  out.input?.on('error', (err) => (failed(err), stopGit(child)));
  if (out.head) child.stdin.write(out.head);
  if (out.input) out.input.pipe(child.stdin);
  else child.stdin.end();
};

// One git process for one request; it is stopped when the caller leaves or its time is over.
export const pipeGit = (call: GitCall, args: string[], out: GitOut) =>
  new Promise<void>((done, refuse) => {
    const { res } = call;
    if (res.closed || out.input?.destroyed)
      return refuse(failOf({ code: 'UNAVAILABLE', message: 'the caller left before git ran' }));
    const child = startGit(call.start, call.repo, args);
    let err: unknown;
    const timer = setTimeout(() => {
      err = failOf({ code: 'TIMEOUT', message: 'the git call took too long' });
      stopGit(child);
    }, call.ms ?? GIT_MS).unref();
    const [stderr, sent] = [stderrOf(child), answer(res, child, out)];
    res.once('close', () => stopGit(child));
    child.on('error', (e) => (err ??= e));
    feed(child, out, (e) => (err ??= e));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) call.log.warn('git exited', { code, args: args.at(-3), stderr: stderr() });
      if (sent()) return (res.end(), done());
      refuse(err ?? failOf({ code: 'UNAVAILABLE', message: 'git gave no answer' }));
    });
  });
