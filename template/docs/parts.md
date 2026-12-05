# What each part does

Each part is in its smallest form, with no example. [README](../README.md#what-it-serves) lists
the folders.

<!-- part:api -->

## api

- `GET /api/template/ping` (public): 200 `{"success":true,"data":{"msg":"pong"}}`.
- Add your routes in `src/api/index.ts`, with their tests in `src/api/index.test.ts`.

<!-- /part:api -->
<!-- part:mcp -->

## mcp

- `template_ping` (scope `template:read`), at `POST /mcp`: it answers `{"msg":"pong"}`.

<!-- /part:mcp -->
<!-- part:ui -->

## ui

- The widget `<template-hello>`, a tile with the id.

<!-- /part:ui -->
<!-- part:worker -->

## worker

- The job `tick`, daily at 04:17 UTC: it logs `tick`.

<!-- /part:worker -->
<!-- part:store -->

## store

- `migrations/001-init.sql` does nothing yet. Put your first table in it before the first run. After it ran, add `002-<name>.sql`: a file that ran never runs again.

<!-- /part:store -->
<!-- part:cli -->

## cli

- `agentage ping` calls the api route `/ping` and prints `pong`.

<!-- /part:cli -->
<!-- part:app -->

## app

- The page `/template` (`127.0.0.1:4243/template` under `up`): the title and an empty state.

<!-- /part:app -->
