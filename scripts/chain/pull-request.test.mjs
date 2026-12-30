import { describe, expect, it, vi } from 'vitest';
import { autoMergeBlocker, openPullRequest, waitForMerge, waitForRun } from './pull-request.mjs';

const REPO = 'agentage/examples';
const URL = `https://github.com/${REPO}/pull/7`;
const CHECKS = {
  type: 'required_status_checks',
  parameters: { required_status_checks: [{ context: 'ci-required' }] },
};
const github = ({ rules = [CHECKS], autoMerge = true, open } = {}) =>
  vi.fn(([command, path, ...rest]) => {
    if (command === 'pr') return path === 'create' ? `${URL}\n` : '';
    if (rest.length > 0) return '{}';
    if (path.includes('/rules/')) return JSON.stringify(rules);
    if (path.includes('/pulls?')) return JSON.stringify(open ? [{ number: 7 }] : []);
    if (path.endsWith('/pulls/7')) return JSON.stringify({ number: 7, html_url: URL, ...open });
    return JSON.stringify({ allow_auto_merge: autoMerge });
  });
const run = (options) => {
  const gh = github(options);
  const isDisarmed = () => gh.mock.calls.some(([args]) => args.includes('--disable-auto'));
  const [push, warn] = [vi.fn(isDisarmed), vi.fn()];
  const url = openPullRequest({
    ...{ repo: REPO, branch: 'chain/pin-examples', title: 't', body: 'b' },
    ...{ gh, push, warn, hold: options?.hold },
  });
  const calls = gh.mock.calls.map(([args]) => args.join(' '));
  const has = (text) => calls.some((call) => call.includes(text));
  return { url, push, warn, has, disarmed: push.mock.results[0]?.value };
};

describe('the chain PR', () => {
  it('is opened and armed when the repo has required checks', () => {
    const { url, push, warn, has } = run();
    expect(url).toBe(URL);
    expect(push).toHaveBeenCalledOnce();
    expect(has(`pr create -R ${REPO} --base master --head chain/pin-examples`)).toBe(true);
    expect(has(`pr merge ${URL} --auto --squash`)).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays open with a warning when auto-merge is not safe or not allowed', () => {
    for (const options of [{ rules: [{ type: 'deletion' }] }, { autoMerge: false }]) {
      const { warn, has } = run(options);
      expect(has('pr create')).toBe(true);
      expect(has('pr merge')).toBe(false);
      expect(warn).toHaveBeenCalledOnce();
    }
    const empty = { type: CHECKS.type, parameters: { required_status_checks: [] } };
    expect(autoMergeBlocker(REPO, github({ rules: [empty] }))).toContain('no required');
  });

  it('is updated, not duplicated, and armed once', () => {
    const armed = run({ open: { commits: 1, auto_merge: {} } });
    expect(armed.push).toHaveBeenCalledOnce();
    expect(armed.has('-X PATCH')).toBe(true);
    expect(armed.has('pr create')).toBe(false);
    expect(armed.has('pr merge')).toBe(false);
    expect(run({ open: { commits: 1, auto_merge: null } }).has('pr merge')).toBe(true);
  });

  it('is never armed on hold, and an armed one is disarmed before the push', () => {
    const fresh = run({ hold: 'why' });
    expect(fresh.has('--auto')).toBe(false);
    expect(fresh.warn).toHaveBeenCalledOnce();
    const armed = run({ hold: 'why', open: { commits: 1, auto_merge: {} } });
    expect(armed.has('--auto ')).toBe(false);
    expect(armed.disarmed).toBe(true);
  });

  it('is left alone when someone added commits to it', () => {
    const { push, warn } = run({ open: { commits: 2, auto_merge: null } });
    expect(push).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('the gate', () => {
  const wait = async (...answers) => {
    const gh = vi.fn(() => {
      const answer = answers.shift() ?? { state: 'open' };
      if (answer instanceof Error) throw answer;
      return JSON.stringify(answer);
    });
    const sleep = vi.fn();
    const result = await waitForMerge(URL, { gh, sleep });
    return { result, gh, sleep };
  };

  it('passes on the merge, also after a failed API call', async () => {
    const { result, gh, sleep } = await wait(new Error('502'), { state: 'closed', merged: true });
    expect(result).toBe('merged');
    expect(sleep).toHaveBeenCalledOnce();
    expect(gh).toHaveBeenCalledWith(['api', `repos/${REPO}/pulls/7`]);
  });

  it('ends at once on a closed PR, and after 30 minutes on an open one', async () => {
    expect((await wait({ state: 'closed', merged: false })).result).toBe('closed');
    const { result, sleep } = await wait();
    expect(result).toBe('timeout');
    expect(sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBe(30 * 60_000);
  });
});

describe('the release run', () => {
  const wait = async (...answers) => {
    const answer = (path) =>
      path.includes('/runs?')
        ? { workflow_runs: answers.shift() ?? [] }
        : { merge_commit_sha: 'abc' };
    const gh = vi.fn(([, path]) => JSON.stringify(answer(path)));
    const sleep = vi.fn();
    const result = await waitForRun(URL, 'release.yml', { gh, sleep });
    expect(gh.mock.calls[1][0][1]).toContain('release.yml/runs?event=push&head_sha=abc');
    return [result, sleep.mock.calls.length];
  };

  it('waits for the end of the run on the merge commit, 20 minutes at most', async () => {
    const ended = (conclusion) => [{ status: 'completed', conclusion }];
    expect(await wait([], [{ status: 'in_progress' }], ended('success'))).toEqual(['success', 2]);
    expect(await wait(ended('cancelled'))).toEqual(['cancelled', 0]);
    expect(await wait()).toEqual(['timeout', 20]);
  });
});
