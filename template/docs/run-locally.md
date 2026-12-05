# Run it locally

Details for the [README](../README.md): how to create the project, why `up` or `build` stops, what
the calls answer, and how to check health and logs.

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

<!-- part:api -->

## Answers

- `POST /api/template/notes` with a write token and the body `{"text":"hi"}`: 200 `{"success":true,"data":{"id":2,"text":"hi","createdAt":...}}`.
- `GET /api/template/notes` with a token: 200 `{"success":true,"data":[{"id":2,"text":"hi","createdAt":...}]}`, the caller's notes, newest first; `?limit=` 1 to 100, default 20.
- `GET /api/template/ping` (public, no token): 200 `{"success":true,"data":{"msg":"pong","notes":1}}`; `notes` counts the rows in the store, `null` without a store.
- A protected route without a token: 401 `{"success":false,"error":{"code":"UNAUTHORIZED","message":...,"agcid":...}}`.
- `POST /notes` with an empty `text` or one over 500 characters: 400 `{"success":false,"error":{"code":"VALIDATION_ERROR",...}}`, with the field named.

Every answer has an `Agcid` response header with the request id. An error body also carries it as
`error.agcid`. A success body does not.

<!-- /part:api -->
<!-- part:app -->

## The app screen

`up` serves the screen at `127.0.0.1:4243/template`. It lists the notes of the caller. The Select sets the limit and reloads the list. The Add button posts the text to `/notes`. An empty text shows the 400 message of the api.

<!-- /part:app -->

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
  lines with the request's `agcid`.

<!-- /part:api -->
<!-- part:worker -->

- The worker job `count-notes` logs the note count. Read it with the same command and the name `worker`.

<!-- /part:worker -->
<!-- part:store -->

- The store is a container. Its migrate job runs once and exits. Its init text is in the logs of the store.

<!-- /part:store -->

The gateway logs nothing.
