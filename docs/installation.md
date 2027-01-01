# `installation.json` of a cloud app host

`installation.json` lists what one cloud app host runs: the program, the shell and the extensions. The program reads it once, at its start. [The app host](apphost.md) says how the router uses each key.

```json
{
  "host": "platform",
  "program": { "version": "0.14.25" },
  "shell": { "package": "@agentage/shell-dashboard" },
  "extensions": [
    {
      "id": "memory",
      "version": "1.2.3",
      "store": "postgres",
      "expose": { "api": "public", "mcp": "public" }
    }
  ],
  "remotes": [{ "id": "market", "origin": "{core}" }]
}
```

## Keys

- `[]` is one entry of a list. The Default column says `required`, or is empty: the key is optional and has no default.
- The file is strict: an unknown key refuses the start.
- The Zod schema is the source. Its JSON schema is `@agentage/apphost/schemas/installation.schema.json`.

<!-- generated installation-keys: npm run docs -->

| Key                          | Type                                             | Default  | Meaning                                                                                 |
| ---------------------------- | ------------------------------------------------ | -------- | --------------------------------------------------------------------------------------- |
| `host`                       | string up to 63 characters                       | required | The name of the host, equal to its folder.                                              |
| `core`                       | string                                           |          | Reserved: the program reads the core from `AGENTAGE_CORE_URL`.                          |
| `program`                    | object                                           | required | The app host program.                                                                   |
| `program.version`            | string                                           | required | The version of the running program, else the start is refused.                          |
| `shell`                      | object                                           |          | The shell at `/`. Without it the host has no shell.                                     |
| `shell.package`              | string up to 214 characters                      | required | A shell package that the program carries.                                               |
| `shell.title`                | string up to 64 characters                       |          | Reserved: the program accepts and ignores it.                                           |
| `shell.home`                 | string                                           |          | Reserved: the program accepts and ignores it.                                           |
| `shell.preferences`          | string up to 128 characters                      |          | The path on this host where the shell reads and writes the user preferences.            |
| `shell.hosts`                | list (2 to 8) of string up to 63 characters      |          | The hosts that an admin switches between in the shell, this host included.              |
| `shell.providers`            | list (1 to 3) of `github`, `google`, `microsoft` |          | The sign-in providers that the signed-out page links to, in this order.                 |
| `primary`                    | string up to 32 characters                       |          | The row whose app is at `/` and whose api part answers the files at `/`. Needs `shell`. |
| `extensions`                 | list of object                                   | required | The extensions of the host, one row each.                                               |
| `extensions[].id`            | string up to 32 characters                       | required | The extension id. Each id is listed once.                                               |
| `extensions[].version`       | string                                           | required | The exact release that runs.                                                            |
| `extensions[].store`         | `postgres`, `git`, `clickhouse`, `sqlite`        |          | The store that the deploy gives the extension.                                          |
| `extensions[].track`         | `latest`                                         |          | For the release tooling: move `version` to each new release. The program ignores it.    |
| `extensions[].settings`      | map of `<key>` to any                            |          | Values for `agentage.settings` of the manifest. The deploy hands them to the part.      |
| `extensions[].expose`        | object                                           |          | The parts that the router serves. A part not named is off.                              |
| `extensions[].expose.mcp`    | `public`, `internal`                             |          | `public`: the router serves `/mcp/<id>`.                                                |
| `extensions[].expose.api`    | `public`, `internal`                             |          | `public`: the router serves `/api/<id>/*`.                                              |
| `extensions[].expose.app`    | `public`                                         |          | The app is in the shell, and its files are at `/app/<id>/*`.                            |
| `extensions[].expose.pages`  | `public`                                         |          | The pages part answers at `/`. One row of a host at most.                               |
| `extensions[].serviceIngest` | list (up to 4) of string                         |          | Api paths below `/api/<id>` that take a service token as sent, with no exchange.        |
| `extensions[].admin`         | `true`                                           |          | A cookie session gets the plain admin token for this row. Needs `access.role`.          |
| `remotes`                    | list (up to 8) of object                         |          | Ids whose `/api/<id>/*` another host answers. Their tools can be sources of `gateway`.  |
| `remotes[].id`               | string up to 32 characters                       | required | The id. It is no row of this host.                                                      |
| `remotes[].origin`           | string                                           | required | `{core}`: the host of `AGENTAGE_CORE_URL`. `{<host>}`: another host of the same site.   |
| `accepts`                    | list (up to 16) of string up to 32 characters    |          | Rows whose api and mcp take an exchange token that another host forwards.               |
| `imports`                    | list of object                                   |          | Reserved, for widgets of other hosts: the program accepts and ignores it.               |
| `imports[].from`             | string                                           | required | The host that serves the widgets.                                                       |
| `imports[].id`               | string                                           | required | The extension on that host.                                                             |
| `imports[].widgets`          | list of string                                   | required | The names of the widgets.                                                               |
| `gateway`                    | object                                           |          | One MCP endpoint `/mcp` for the tools of many ids.                                      |
| `gateway.enabled`            | boolean                                          | required | `true`: the host serves `/mcp`. `false`: as with no key.                                |
| `gateway.sources`            | list (1 to 16) of string up to 32 characters     | required | The ids whose tools `/mcp` lists. Each one is a row or a remote.                        |
| `gateway.view`               | string up to 32 characters                       |          | The row whose api answers which sources and tools a caller sees.                        |
| `aliases`                    | list (up to 8) of object                         |          | Other public addresses of an MCP part, each one a complete OAuth resource.              |
| `aliases[].origin`           | string                                           | required | The https origin of the other address.                                                  |
| `aliases[].path`             | string                                           | required | The path that clients call on that origin.                                              |
| `aliases[].to`               | string                                           | required | The path on this host that the edge sends it to: `/mcp/<id>` of a row.                  |
| `access`                     | object                                           |          | Keeps the host for one auth role.                                                       |
| `access.role`                | `admin`                                          | required | The auth role that gets the host.                                                       |
| `access.else`                | string                                           | required | The https page for any other signed-in user.                                            |

<!-- end installation-keys -->

## Rules across keys

The start refuses a file that breaks one of these rules. `agentage-apphost-cloud --check <folder>` refuses it too, with one line for each problem, such as `installation.json primary: <why>`.

| Keys         | Rule                                                                                                                                                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`       | With `--check`, it equals the name of the folder.                                                                                                                                                                                                                      |
| `extensions` | An id is listed once. The id `router`, an id that no manifest may take (such as `host` or `api`), an id that ends in `-pages`, and an id that names a shell (`shell`, `shell-*`, or the last part of `shell.package`) are refused. One row at most has `expose.pages`. |
| `shell`      | It names a package that the program carries. A host with a shell has no row with `expose.pages`. The id in `shell.preferences` is a remote, or a row with `expose.api` `public`. `shell.hosts` names each host once, this host included.                               |
| `primary`    | It names a row with `expose.app`, and the host has a `shell`. It is no first path segment that the host keeps, such as `api`.                                                                                                                                          |
| `remotes`    | An id is listed once and is no row, no `primary` and no reserved id.                                                                                                                                                                                                   |
| `accepts`    | An id is listed once and is a row.                                                                                                                                                                                                                                     |
| `gateway`    | An id in `sources` is listed once and is a row or a remote. The `view` is a row.                                                                                                                                                                                       |
| `aliases`    | The `to` is `/mcp/<id>` of a row. One `origin` lists a `path` and a `to` once. The start refuses the origin of the host itself.                                                                                                                                        |
| `admin`      | The host has `access.role`.                                                                                                                                                                                                                                            |

The rules are in `cloud-rules.ts` of `packages/apphost/src`. The two `shell` rules are in `cloud-page.ts` (`servedShell`), which the start and `--check` both call.

## The file of a machine

The local daemon has its own `installation.json`, and the cli writes it. A row there has an `id`, a `version` or a `source` (an absolute folder), and `enabled`. The daemon keeps other keys as they are. `source` and `enabled` are refused on a cloud host. See [the daemon](daemon.md).
