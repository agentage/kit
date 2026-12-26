import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export const REPO = 'agentage/kit';

export const run = (file, args) =>
  execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
export const gitHere = (...args) => run('git', args);
export const ghHere = (args) => run('gh', args);

export const say = (line) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  return line;
};
export const warn = (line) => {
  console.log(`::warning::${line}`);
  return say(line);
};

// One clear line in the red run, not a stack.
export const orFail = (main) => {
  try {
    main();
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
};
