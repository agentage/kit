# What each part does

The parts show one example, notes: each caller adds short notes and lists them, newest first.
[README](../README.md#what-it-serves) lists the folders.

<!-- part:api -->

## api

- `POST /api/template/notes` (scope `template:write`) with the body `{"text":"hi"}`: 200 `{"success":true,"data":{"id":2,"text":"hi","createdAt":...}}`. An empty `text` or one over 500 characters: 400 `VALIDATION_ERROR`, with the field named.
- `GET /api/template/notes` (scope `template:read`): 200 with the caller's notes, newest first; `?limit=` 1 to 100, default 20.
- `GET /api/template/ping` (public): 200 `{"success":true,"data":{"msg":"pong","notes":1}}`; `notes` counts the rows in the store, `null` without a store.
- A protected route without a token: 401 `{"success":false,"error":{"code":"UNAUTHORIZED","message":...,"agcid":...}}`.
- The notes live in the store part when you keep it, else in memory. The routes reach them through `notesOf` in `src/lib/notes.ts`.

Call it through the gateway of `up --docker`:

```bash
T=$(npx agentage extension token --scope template:write)
curl -s -H "Authorization: Bearer $T" -H 'content-type: application/json' -d '{"text":"hi"}' localhost:4280/api/template/notes
curl -s -H "Authorization: Bearer $T" localhost:4280/api/template/notes
```

<!-- /part:api -->
<!-- part:mcp -->

## mcp

- `template_list_notes` (scope `template:read`) and `template_add_note` (scope `template:write`), at `POST /mcp` with the same token. They use the same seam, `src/lib/notes.ts`.

<!-- /part:mcp -->
<!-- part:ui -->

## ui

- The widget `<template-notes>`, a tile that shows the latest notes.

<!-- /part:ui -->
<!-- part:ui+mcp -->

- The widget loads the notes with the tool `template_list_notes`.

<!-- /part:ui+mcp -->
<!-- part:worker -->

## worker

- The job `count-notes`, daily at 04:17 UTC: it logs the count of notes, or a skip without the store part.

<!-- /part:worker -->
<!-- part:store -->

## store

- `migrations/001-notes.sql` makes the table `notes`. `seeds/001-note.sql` adds one note of the owner `local`, once, on an empty store.

<!-- /part:store -->
<!-- part:cli -->

## cli

- `agentage ping` calls the api route `/ping` and prints `pong`.

<!-- /part:cli -->
<!-- part:app -->

## app

- The screen Notes at `/template` (`127.0.0.1:4243/template` under `up`). It lists your notes (`GET /notes`), has a `Select` for the limit and a form that adds a note (`POST /notes`). An empty text shows the 400 message of the api.

<!-- /part:app -->
