# Run it locally

Details for the [README](../README.md): how to create the project, why `up` or `build` stops, and
how to check health and logs. What the calls answer: [parts.md](parts.md).

## Create

The id has lowercase letters, digits and `-`. It starts with a letter. It is not a part name.

## When up or build stops

Commit before `up`. `up` needs one git commit, or `COMMIT_SHA` set. Without one it fails with
`git rev-parse failed`.

`build` needs a clean git tree. Outside a repo it stops with "is not a git checkout". With
uncommitted changes it stops with "has uncommitted changes: commit first".

`up` needs ports 4280 (gateway) and 4281 (dev token issuer) free. When another working copy holds
them, `up` refuses and names its compose project. To free them, run `npx agentage extension down`
in that folder, or find the holder with `docker ps`.

## Health and logs

- The gateway answers 404 on `/health`. Each part serves its own `/health` on container port 3000.
  `up` does not publish that port. `up` has already checked each one when it prints `ready`.
- `docker ps` lists the gateway, the issuer and one container each for the parts that run as a
  service.

<!-- part:cli -->

- The `cli` part has no container.

<!-- /part:cli -->

- The gateway and the store do not answer on port 3000, so name a part.

<!-- part:api -->

- The api: run this inside this folder:
  `docker compose -f .agentage/compose.json exec api wget -qO- localhost:3000/health`.
- To read the api logs, run:
  `docker compose -f .agentage/compose.json logs --no-color --tail 80 api`. The api logs JSON
  lines with the request's `agcid`. Every answer has an `Agcid` response header with the request
  id; an error body also carries it as `error.agcid`.

<!-- /part:api -->
<!-- part:worker -->

- The worker logs each job run. Read it with the same command and the name `worker`.

<!-- /part:worker -->
<!-- part:store -->

- The store is a container. Its migrate job runs once and exits. Its init text is in the logs of the store.

<!-- /part:store -->

The gateway logs nothing.

## Acceptance

`npm run accept` walks the flow of a user with the cli: it starts its own daemon, installs this
folder in dev mode and lists it. It prints one `PASS` or `FAIL` line for each step and exits 0 only
when every step passed. Build first:

```bash
npm ci
npm run build
npm run accept
```

With no `src/agents/*.agent.md` file it prints a `SKIP` line after these three steps. With agent
files it also runs the first agent, reads the run, and checks that an endless run stops at its
limit. These steps need a cli that has the `agent` command. They use test engines only, so they call
no model.

| Env variable           | Meaning                                     | Default                      |
| ---------------------- | ------------------------------------------- | ---------------------------- |
| `AGENTAGE_BIN`         | the cli to test with                        | `node_modules/.bin/agentage` |
| `AGENTAGE_DAEMON_PORT` | the port of the own daemon; it must be free | `4299`                       |

The script sets `AGENTAGE_CONFIG_DIR` to a temp folder, so it never uses your own daemon, and it
stops its daemon at the end. It is not part of `npm run verify` or of CI.
