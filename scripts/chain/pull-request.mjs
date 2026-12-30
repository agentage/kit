const BASE = 'master';

// Why auto-merge must stay off for this repo, or null. With no required check it merges at once.
export const autoMergeBlocker = (repo, gh) => {
  const rules = JSON.parse(gh(['api', `repos/${repo}/rules/branches/${BASE}`]));
  const required = rules.some(
    (rule) =>
      rule.type === 'required_status_checks' && rule.parameters?.required_status_checks?.length > 0
  );
  if (!required) return `${repo} has no required status checks`;
  const { allow_auto_merge: allowed } = JSON.parse(gh(['api', `repos/${repo}`]));
  return allowed === false ? `${repo} does not allow auto-merge` : null;
};

const openOf = (repo, branch, gh) => {
  const head = `${repo.split('/')[0]}:${branch}`;
  const [found] = JSON.parse(gh(['api', `repos/${repo}/pulls?state=open&head=${head}`]));
  return found && JSON.parse(gh(['api', `repos/${repo}/pulls/${found.number}`]));
};

// REST where possible: PAT_TOKEN cannot run the GraphQL query of `gh pr edit`.
// hold: why this change must wait for a person, or nothing.
export const openPullRequest = ({ repo, branch, title, body, hold, gh, push, warn }) => {
  const open = openOf(repo, branch, gh);
  if (open?.commits > 1) {
    warn(`${open.html_url} has commits of someone else: not updated to "${title}"`);
    return open.html_url;
  }
  // Before the push: an armed PR would merge the held change on green.
  if (hold && open?.auto_merge) gh(['pr', 'merge', open.html_url, '--disable-auto']);
  push();
  const text = ['-f', `title=${title}`, '-f', `body=${body}`];
  if (open) gh(['api', '-X', 'PATCH', `repos/${repo}/pulls/${open.number}`, ...text]);
  const create = ['pr', 'create', '-R', repo, '--base', BASE, '--head', branch];
  const url = open?.html_url ?? gh([...create, '--title', title, '--body', body]).trim();
  const blocker = hold ?? autoMergeBlocker(repo, gh);
  if (blocker) warn(`${blocker}: ${url} waits for a merge by hand`);
  else if (!open?.auto_merge) gh(['pr', 'merge', url, '--auto', '--squash']);
  return url;
};

// 'merged', 'closed' or 'timeout'. The default is 30 minutes of one-minute polls.
export const waitForMerge = async (url, { gh, sleep, tries = 31 }) => {
  const [repo, number] = new URL(url).pathname.slice(1).split('/pull/');
  for (let left = tries; left > 0; left -= 1) {
    try {
      const pr = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}`]));
      if (pr.merged) return 'merged';
      if (pr.state === 'closed') return 'closed';
    } catch (error) {
      // One failed API call must not end a 30 minute wait.
      console.log(`${url}: ${error.message}`);
    }
    if (left > 1) await sleep(60_000);
  }
  return 'timeout';
};

// The conclusion of the push run of a workflow on the merge commit, or 'timeout' (20 minutes).
export const waitForRun = async (url, workflow, { gh, sleep, tries = 21 }) => {
  const [repo, number] = new URL(url).pathname.slice(1).split('/pull/');
  for (let left = tries; left > 0; left -= 1) {
    try {
      const { merge_commit_sha: sha } = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}`]));
      const runs = `actions/workflows/${workflow}/runs?event=push&head_sha=${sha}`;
      const [last] = JSON.parse(gh(['api', `repos/${repo}/${runs}`])).workflow_runs;
      if (last?.status === 'completed') return last.conclusion;
    } catch (error) {
      console.log(`${url}: ${error.message}`);
    }
    if (left > 1) await sleep(60_000);
  }
  return 'timeout';
};
