# Changes of `@agentage/data`

What a user of the package sees, by version. A version with no note is not listed. The [releases](https://github.com/agentage/kit/releases) list every commit.

## 0.2.5

- Internal changes only.

## 0.2.4

- Internal changes only.

## 0.2.3

- `ops delete-user <user> --yes --from <old repo> --ext <id>` also removes the refs and objects of the user from the old shared repo of the split, so a rollback cannot bring the user back.

## 0.2.2

- `ops split-git --back-sync` marks the old repo as safe for `receive-pack`, so it runs as root on a repo of another owner.

## 0.2.1

- A postgres reply waits for the reply gate, and a user delete waits for the calls in flight and keeps the mark of the user. An SQLite integer past 2^53 is read as a bigint.

## 0.2.0

- The admin door is open for `postgres` and for `git`, as it was for `sqlite`. The migrate route of postgres is on, and `AGENTAGE_DATA_PG_MIGRATE=off` refuses it.
- A git database holds named repos beside its default repo, and a snapshot holds a bundle of each one.
- `ops export-user` and `ops delete-user` cover the postgres rows of a user. `ops delete-user` runs while the service runs: it asks the service on the ops socket to close the handles of the user.
- A git database with `force: true` in `data.json` admits a push that is not a fast-forward, to `refs/heads/main` of its own repo only (the replace of a state snapshot), and audits each one. The lease on the old head stays with the client. Git sends that value with a lease and with `-f` alike, so the service cannot tell them apart.
  - The service removes the objects that a replaced state leaves behind. That is ten minutes after the push that replaced the state, or at once when the room is under the push limit.
- The operator has `ops delete-migration` and `ops split-git`. `split-git` reads the refs of one shared repo, copies them into a repo of each user, and pushes them back.
