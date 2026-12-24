# Operator commands of the data service

[The data service](data-service.md) has the routes, the settings and the doors. This page is for the person who operates the node of the data.

Commands in the image, run by the estate operator on the stores node as `docker exec <container> ops <command>` (the entry is `packages/data/dist/ops.js`). They are not HTTP routes, so no extension can reach them. Each one reads `AGENTAGE_DATA_DIR` (default `/data`); archives go to stdout, messages to stderr. The copy is made in a temp folder under `TMPDIR` first, then streamed by `tar`.

| Command                                                                        | Does                                                                                                                                                                      |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `export-user <user>`                                                           | a tar of `<user>/` across all extensions and types; git repos as bare repos; the postgres rows as JSON lines                                                              |
| `snapshot`                                                                     | the backup tar of every user, `_global` and `_migrations`: `<top>/<ext>/sqlite/<name>/db.sqlite`, `<top>/<ext>/git/<name>.bundle`, `<top>/<ext>/git/<name>/<repo>.bundle` |
| `delete-user <user> --yes [--files-only] [--from <old repo> --ext <id>]`       | the service closes the handles of the user, then the command removes the rows on postgres and `<data>/<user>/`; prints each with its count                                |
| `delete-migration <ext> <name> <file> (--yes \| --dry-run)`                    | removes the last stored migration file of one SQLite database, so the extension can post a corrected set                                                                  |
| `split-git --from <bare repo> --ext <id> (--dry-run \| --copy \| --back-sync)` | moves one shared bare repo into a repo of each user, and back: [data-split-git.md](data-split-git.md)                                                                     |

## Users, files and links

- `<user>` has the rule of the token `sub`: `_global`, `_migrations`, `..`, a `/` or an empty name is refused. A symbolic link in place of the user folder is refused. A link or special file inside is skipped (export, snapshot) or removed as a link (delete), never followed. Dot names (`.deleted`, temp folders) are not copied.
- A SQLite file is copied with the SQLite online backup, so a file that the service writes meanwhile gives a clean copy. A repo with alternates is refused, as in the service.
- A git repo is exported as a bare repo: `git clone --mirror --no-local`, by `export-user` and by `snapshot`. `delete-user` prints each path with its bytes, then the total.
- The rows of the user on postgres: each table of `public` is under the owned-table rule, so its column `owner` holds the user id. The commands reach the rows only in the container of the service. There they run as the admin login of each service (`admin/<service>`), the login of the admin door.
  - Elsewhere each command says on stderr that the rows are not covered, and `delete-user` needs `--files-only`. When `data.json` names no postgres database, the commands say nothing of postgres.

## `snapshot`

- `snapshot` has the member layout that `scripts/backup-data-node.sh` of the estate checks (no dot part, no link). A repo with no ref has no bundle. A named repo of a git database is a bundle too, one folder deeper: `<top>/<ext>/git/<name>/<repo>.bundle`.
  - A file or a folder that is gone when the walk lists it is left out, and the snapshot ends with exit 0. A name that goes while its part is copied can still end the snapshot with exit 1.

## `export-user`

- `export-user` writes the rows as JSON lines, one file by table: `<user>/<ext>/postgres/<database>/<table>.jsonl`. Each line is one row, a column by column, as postgres prints it. An ordinary table is read by itself: the rows of a child of an old-style `INHERITS` parent are in the file of that child.
  - The folder `<user>/<ext>/postgres/<database>` and each file are written from new. The rows are read in pages of 100 at most: a page starts at one row and doubles while it stays under 4 MiB of text. The 4 MiB count bytes, as the reply cap does. A page over the reply cap of a call (16 MiB) is read again in two, down to one row.
  - After a cut, the size of a page grows again: each page that passes adds one row. A page starts after the last row of the page before. The cursor keeps a row that a user writes meanwhile from shifting the others. The export is not one snapshot. A row updated after its page can be read again.
  - A row written behind the cursor is left out. Each page reads the whole table. A page past the 10 s statement limit of a call ends the export with a time-out, for every user of that extension. A table whose name is not a file name stops the export before a folder goes. A place is written into a new folder beside its old export.
  - The new folder takes its name when each table of the place is written. So a stop leaves the export that was there, and the folder of work goes. A stop still ends the export: `export-user` exits 1 with no archive, and the files are not exported either.

## `delete-user`

- `delete-user` removes the rows first, a child of a key before its parent. Each table is one statement of 10 s at most: when one fails, the files stay and the command exits 1. The tables that went stay removed. It prints one line by table with rows, as the table ends: a stop on a later table keeps the lines of the tables before.
  - Each statement reads the whole table, because no index on `owner` comes with the rule of the kit. An index on `owner` in the migration of the extension is what helps a big table. With `--files-only` the rows stay, and the command says so. A user with rows and no folder gets `no files of <user>` after the lines of the rows.
  - The rows are gone only when the removal of the folder itself fails after the rows went: fix the folder and run the command again. A link in place of the user folder is refused at the walk, before the close: the rows stay.
- `delete-user` runs under `docker exec` while the service runs. The command walks the folder first: the walk only reads, and it can be long. Then it asks the service on the ops socket to close the handles of the user. From that moment the service refuses each call of that user with `UNAVAILABLE` (503).
  - The close also waits for each postgres call and each git call of the user that passed the guard before the close. It waits inside the same 40 s. When a call is still running at the end of that time, the command fails and removes nothing, and the user is released. The command removes the rows and then the folder.
  - After a success the user stays refused for the rest of the 10 minutes: an exchange token that was minted before the delete lives 5 minutes, and it must not write a new row. After a failure the command releases the user, so a retry and the user both work at once.
  - Nothing goes before that close, so a refusal leaves the user as it was: the files and the rows. The walk runs while the service still serves the user. When the first walk found no folder, the command walks once more right after the close. A folder that a call in flight made then is removed with the rest.
  - A file or a folder that goes during the walk counts 0 and is left out. A folder that goes between the walk and the removal prints no line of files. The service keeps the user in its memory only, for 10 minutes from its close. The user is free again when the command dies or fails.
  - A removal that takes longer, or a restart of the service during the removal, ends the refusal before the end. So run the command when no deploy of the service runs. Remove a folder that takes longer than 10 minutes by hand. The service serves the user again once the refusal is over: a row or a file written then stays.
  - The command removes the data and not the account: the user can write new data with a new token after the 10 minutes. After a success you need not run the command again. Run it again only when it exited with an error. The numbers of the report are those of the last walk.
- With no socket the port check decides, as before: the command removes the folder at once when the port refuses the connection. It refuses when the port answers, or is not proven stopped, and nothing is on the socket. An image before the ops socket needs the old way.
  - Scale the service to 0, then run the image once with the same bind: `docker run --rm --entrypoint ops -v /var/lib/agentage/data/<host>:/data <image> delete-user <user> --yes --files-only`. The port check cannot see a service in another container: stopping the service is the duty of the operator.

## The ops socket

- The ops socket: the running service listens on `AGENTAGE_DATA_OPS_SOCKET` (default `/tmp/agentage-data-ops.sock`, a file of mode `0600` in the container). One line goes in and one line comes out, by connection. `close <user>` answers `closed <user>` when the handles of the user are closed.
  - It answers `error <reason>` when a handle stays. From a `close` on, the service refuses each call of that user with `UNAVAILABLE` (503), until `release <user>`, which answers `released <user>`, or 10 minutes.
  - So a caller sends `release <user>` after each answer but `closed`, and an operator can free a user by hand with that line. A line over 128 characters with no newline cuts the connection, with no answer.

## `delete-migration`

- `delete-migration` removes the last stored file of one SQLite database of one extension. A stored migration file is final: the migrate route answers 409 to the same name with other content. A stored file that fails in every database of the users makes each open of that database fail. The extension cannot replace the file, so the operator removes it, and the extension posts a corrected set.
- The service stores the migrations of an extension in `<data>/_migrations/<ext>/<name>/`. A store that runs makes a staging folder `.stage-<uuid>` beside it. The start of the service removes each staging folder that is there: only a crash leaves one. A folder that cannot go stays, and the start names it in a warning.
- Only the last stored file goes: `PRAGMA user_version` counts the files that ran and names none of them.
- The command reads `user_version` of each holder: the global database, and the database of each user that has one. When a database ran the file, the command refuses and removes nothing. Post a new migration instead.
- With the service running, the command closes the handles of each user that holds the database, over the ops socket. It releases each user at the end, also after a refusal. A parked user gets 503 for its calls from its own close to the end of the whole run. The first holder waits for the close of all the others.
  - The text of the 503 is the same as for `delete-user`. The service knows the close and not the command that sent it, so its text names an operator command.
- The service must be stopped when the global database of that name exists: the command refuses while it answers on its port.
- `--dry-run` prints `user_version` of each holder and the line of what would go. Its verdict is the one of the real run. It removes nothing and parks nobody. Its read leaves `db.sqlite-shm` and an empty `db.sqlite-wal` beside each database, as the read of the real run does.
- While a post of migrations is in flight, a `.stage-<uuid>` folder sits in the folder of the extension. The command refuses while one is there. A staging folder that a crash left stays until the next start of the service, and the command refuses until then. The dry run makes the same checks as the real run.
- A holder that the first listing missed refuses the removal: nothing was parked or read of it. Run the command again. A stray entry beside the stored files is refused: the service refuses the whole folder while it is there.
