# `split-git`: one shared git repo into a repo of each user

The [operator command](data-operator.md) `ops split-git` moves the refs of one shared bare repo of an extension into the git databases `vaults` and `state` of each user. `--back-sync` is the way back.

## The dry run and its report

- `split-git --from <bare repo> --ext <id> --dry-run` reads one shared bare repo of an extension and writes a report to stdout as JSON. It writes nothing else. The exit is 1 when a name is refused. It is 1 when a target is over the limits of the kit, or when the old repo does not fit one read.
- The old repo comes from a bind: `docker exec <container> ops split-git --from /old/<repo> --ext <id> --dry-run`. It must be a bare repo outside the data folder. The check follows real paths, so a link into the data folder does not pass. The old repo can belong to another user: the command marks it as safe for git.
  - Its files must be readable by the user of the image. The id of the extension follows the rule of the kit: lowercase letters, digits and `-`, a letter first, at most 32 characters, and not a name the platform owns.
- Its refs have three forms. `refs/vaults/<u>/<v>/heads/*` and `refs/vaults/<u>/<v>/conflicts/*` go to the named repo `<v>` of the git database `vaults` of the user `<u>`. `refs/users/<u>/state` goes to `refs/heads/main` of the repo of the git database `state`.
- The report counts the users, the vaults and the refs by kind. It gives one line by user. It names the first 50 refs that are left out, under `leftOutRefs`. The count of all of them stays under `leftOut`. A ref is left out when it has none of the three forms.
- A named repo over 1000 refs, or a user over 1000 named repos, is over the limits of the kit. The report lists each one under `over`, one line by target and one by user. The count is on the old repo only. What a repo on the data folder holds is not counted.
- A ref is refused when its user is not a user id of the data folder. It is refused when its vault is not a repo name of the kit. It is refused when its name is not a ref name of the kit, or over 200 characters. The report names each refused ref with its reason.
- The list of refs is read in one command of at most 256 MiB of lines. A repo over that ends with a refusal, and nothing is written.

## The copy

- `--copy` puts each ref of the report into the repo of its user. It makes each repo as the service makes one. Then it fetches the refs and their objects from the old repo over the file protocol.
- `--copy` writes nothing with a refused name, and nothing with a target over a limit of the kit. The dry run is the report of what the operator settles first.
- `--copy` replaces the value of a ref of a repo of the plan. It removes a ref that the old repo no longer has. The guard below keeps a copy after the cut from putting an old ref in the place of one that the extension wrote.
- A second read of the old repo ends the copy. The report counts the repos that the copy wrote and the differences. The exit is 0 with 0 differences. The exit is 1 when the old repo changed during the copy: run it again. A ref with a refused name that comes during the copy counts as a difference, and so does a target over a limit.
  - The report lists at most 50 lines under `different` and 50 under `stale`. The count under `differences` covers all of them.
- A repo that is as the old repo has it now gets no git call. So a second copy takes the delta only.
- Each repo of the plan holds the value of its refs after the copy in `split-git.json`. An export and a snapshot hold refs and objects only, so a repo that comes back from a snapshot has no ledger. The copy writes the ledger again only when that repo is as the old repo has it now.
  - A ref of that repo with a value older than the old repo is refused, as a value of another hand is. Before the cut such a repo holds a copy only. Remove its folder by hand, and the copy makes the repo and writes the refs again.
- A ref moves or goes only when the last copy wrote its value, for the writes made before the run. A repo that no copy made is refused the same way. A repo that lacks a ref which the ledger names and the old repo still has is refused too.
  - Run the copy while no extension writes to the repos of the split: before the cut, or with the data service of that host stopped. Each repo is read again right before its write. A ref that appeared there in the meantime refuses the run.
- A link on the way to a repo of the split is refused, and the repo itself is not a link. The copy checks this for each repo that it writes or cleans, and the back-sync for each repo of the split. The way to the repo `state` of a user is `<user>/<ext>/git/state`, then `repo.git`.
  - The way to a named repo is `<user>/<ext>/git/vaults`, then its folder `<name>`, then `repo.git`. So the copy never writes through a link into the folder of another user or outside the data folder. The path of the old repo (`--from`) is not checked for links: only its real path must be outside the data folder.
- Both commands list the repos of the split first, and the listing refuses more. It refuses each link that has the name of a user or of a repo. The places are four: the data folder, `<user>/<ext>`, `<user>/<ext>/git` and `<user>/<ext>/git/vaults`. A link with another name there changes nothing. So no repo of the split is left out of the way back without a word.
- A repo of the split that the old repo no longer feeds loses its refs, and a named repo its folder. Each one that loses a ref or its folder is named on stderr with its count of refs, and counted under `removed`. A named repo without a ledger keeps its folder, and the copy is refused.
  - A repo that keeps its folder gets an empty ledger when its ledger still names a ref, so its refs can come back from the old repo. A copy refused because no repo of the plan is on the data folder comes before the first write, so such a ledger stays. The guard refuses when the old repo holds that ref again.
  - Remove `split-git.json` in that repo by hand when the cut is not done.
- A copy is refused while repos with a ledger are there and no repo of the plan is on the data folder. So an empty old repo, or that of another host, removes nothing. An old repo of another host that names a user of this host is not seen as wrong. Run the copy with the old repo of this host.

## The way back

- `--back-sync` is the way back of the cut. It reads the repos of the split and pushes their refs into the old repo, so the old image serves the extension again. The repos of the split are only read, and the old repo is written.
- The mapping is the reverse of the copy. `refs/heads/main` of the state repo of user `<u>` goes to `refs/users/<u>/state`. `refs/heads/<name>` and `refs/conflicts/<rest>` of the named repo `<v>` of user `<u>` go to `refs/vaults/<u>/<v>/heads/<name>` and `refs/vaults/<u>/<v>/conflicts/<rest>`.
  - A ref of a new repo with no place in the old layout, such as a tag, is left out. The report counts all of them under `leftOut` and names the first 50 under `leftOutRefs`.
- The rule of one move has three cases. The old repo holds the value of the new ref, and the move is `same`: nothing is pushed. The old repo holds no such ref, and the ref is pushed. The old repo holds the value that the last copy wrote, and the ref is pushed with force: the new repo moved on after the cut. Any other move is refused: the cut is not done, or another hand wrote there.
- The ledger `split-git.json` of a repo says what the last copy wrote. A repo without a ledger, one that comes back from a snapshot, is refused when the old repo holds another value.
- The back-sync never removes a ref in the old repo. An old ref whose new ref no repo of the split holds is kept. The report counts each one under `kept` and names the first 50 under `keptRefs`. Old refs with a refused name or user are not reported here. The dry run of the copy reports them.
- The back-sync reads each repo of the split once. A write that lands after that read is not in the old repo. Set the memory service to 0 replicas before the back-sync, and keep the data service up: the estate script runs the command in the running data container.
  - Only the service key of memory and the admin door reach the git databases of `memory`, so with memory at 0 replicas no user write lands. Start the old image after the back-sync.
- One refused move stops the command before the first push, and nothing is pushed. The report names each refused move, in the dry run and in the real run. A line on stderr gives the first one. `--dry-run` alone is the dry run of the copy.
- The pushes go in the order of the repos of the split, one `git push` by repo that has a move to push. Each move goes with a lease on the value that the command read in the old repo. A write in the old repo after that read refuses the push. A push that git refuses stops the command with the exit 1, and the pushes that went stay.
  - The report counts them under `pushed`. Run the command again: a second run pushes what is left only. The bind of the old repo must allow writes. The old repo belongs to another user, so the back-sync has to run as root. The push marks the exact real path of the old repo as a safe directory for `receive-pack`, and no other path.
  - The files that it makes in the old repo belong to root then: give the old repo its owner back after the run.

## Delete a user from the old repo

- `delete-user <user> --yes --from <old repo> --ext <id>` also removes the user from the old shared repo of the split, so a rollback cannot bring the user back. The two options come together, and the old repo must be outside the data folder (same check as `split-git`).
  - The command deletes each old ref that the copy maps to that user (`refs/vaults/<user>/<vault>/heads|conflicts/...` and `refs/users/<user>/state`, the same pattern as the copy), also a vault that exists in the old repo only. No other ref is touched.
  - Then it expires the reflogs and runs `git gc --prune=now` on the old repo, so the objects that only the user reached are gone. This is safe because the old repo is only a rollback copy and no service writes to it: run it with memory at 0 replicas or after the cut.
  - It marks only the exact real path of the old repo as safe, and it needs the same uid as the back-sync (the old repo belongs to another user, and the files that git writes belong to root: give the old repo its owner back). A second run removes 0 refs and prunes again.
  - The command prints `removed <n> refs of <user> from the old repo` and one JSON audit line `delete-user-old-repo` on stderr. With no `--from` the command removes the data of the user only, as before. When the old repo is not there, it says so and exits 0.
  - The back-sync after a delete does not bring the user back, because the repos of the user are gone. The back-sync still never removes a ref: an old ref that no repo of the split holds, for example a dropped vault, stays under `kept`. Run `delete-user` with `--from` for each user that is deleted after the cut, before a rollback.
