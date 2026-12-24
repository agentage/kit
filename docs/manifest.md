# The manifest

The manifest is the `agentage` block of the `package.json` of an extension. This page is its one key reference. [Write the parts](parts.md) says how to write the code of each part.

```json
{
  "name": "@me/notes",
  "version": "0.1.0",
  "engines": { "agentage": "^0.30" },
  "agentage": {
    "id": "notes",
    "parts": { "api": true, "app": true, "cli": true },
    "app": {
      "title": "Notes",
      "icon": "notebook",
      "nav": [{ "title": "Recent", "path": "recent" }]
    },
    "commands": [
      {
        "name": "add",
        "summary": "Add a note",
        "args": [{ "name": "text", "type": "string", "description": "the text of the note" }]
      }
    ],
    "databases": { "notes": {} }
  }
}
```

## Keys

- `<key>` in a path is a name that you choose. `[]` is one entry of a list.
- The Default column says `required`, gives the default, or is empty: without the key, nothing is set.
- `required in its form` is for a key of one form of an entry: a nav item needs `path`, a nav group needs `items`.
- The manifest is strict: an unknown key under `agentage` is refused.
- The Zod schema is the source. Its JSON schema is `@agentage/extension/schemas/extension-package.schema.json`.

<!-- generated manifest-keys: npm run docs -->

| Key                                      | Type                                                                             | Default              | Meaning                                                                                                                                                        |
| ---------------------------------------- | -------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                   | string up to 214 characters                                                      | required             | The npm name. A first-party id needs `@agentage/`.                                                                                                             |
| `version`                                | string                                                                           | required             | An exact semver version.                                                                                                                                       |
| `engines`                                | object                                                                           | required             | The npm `engines` block.                                                                                                                                       |
| `engines.agentage`                       | string up to 64 characters                                                       | required             | The range of kit versions the extension runs on.                                                                                                               |
| `agentage`                               | object                                                                           | required             | The extension manifest.                                                                                                                                        |
| `agentage.id`                            | string up to 32 characters                                                       | required             | The extension id: a lowercase letter, then lowercase letters, digits or `-`. Never a reserved name.                                                            |
| `agentage.parts`                         | object                                                                           | required             | The parts. At least one of `pages`, `ui`, `app`, `api`, `mcp`.                                                                                                 |
| `agentage.parts.pages`                   | boolean or object                                                                |                      | Static pages: a map of path to text or bytes.                                                                                                                  |
| `agentage.parts.pages.entry`             | string up to 256 characters                                                      |                      | Entry file, when not `./dist/<part>/index.js`.                                                                                                                 |
| `agentage.parts.ui`                      | boolean or object                                                                |                      | Widgets: custom elements on `@agentage/widget`.                                                                                                                |
| `agentage.parts.ui.entry`                | string up to 256 characters                                                      |                      | Entry file, when not `./dist/<part>/index.js`.                                                                                                                 |
| `agentage.parts.app`                     | boolean                                                                          |                      | A React page in the app shell. Needs `agentage.app`.                                                                                                           |
| `agentage.parts.api`                     | boolean or object                                                                |                      | HTTP routes under `/api/<id>/`.                                                                                                                                |
| `agentage.parts.api.entry`               | string up to 256 characters                                                      |                      | Entry file, when not `./dist/<part>/index.js`.                                                                                                                 |
| `agentage.parts.mcp`                     | boolean or object                                                                |                      | MCP tools, served as `<id>_<name>`.                                                                                                                            |
| `agentage.parts.mcp.entry`               | string up to 256 characters                                                      |                      | Entry file, when not `./dist/<part>/index.js`.                                                                                                                 |
| `agentage.parts.worker`                  | boolean or object                                                                |                      | Jobs on a five-field cron.                                                                                                                                     |
| `agentage.parts.worker.entry`            | string up to 256 characters                                                      |                      | Entry file, when not `./dist/worker/index.js`.                                                                                                                 |
| `agentage.parts.worker.own`              | boolean                                                                          | `false`              | Asks for the worker as its own service. The host config grants it.                                                                                             |
| `agentage.parts.worker.work`             | object                                                                           |                      | Asks for a fixed-size work folder (`ctx.work`). Needs `own: true`.                                                                                             |
| `agentage.parts.worker.work.sizeMb`      | integer 64 to 8192                                                               | required             | The size of the folder in MiB.                                                                                                                                 |
| `agentage.parts.worker.egress`           | list (up to 16) of string                                                        |                      | Host names the worker may reach through the egress proxy. Needs `own: true`. Lower case, two labels or more, unique; no scheme, path, port, `*` or IP address. |
| `agentage.parts.cli`                     | boolean or object                                                                |                      | Terminal commands. Needs `agentage.commands`.                                                                                                                  |
| `agentage.parts.cli.entry`               | string up to 256 characters                                                      |                      | Entry file, when not `./dist/<part>/index.js`.                                                                                                                 |
| `agentage.parts.store`                   | `postgres`, `signoz`, `git`, `clickhouse` or object                              |                      | The store that `ctx.store` opens.                                                                                                                              |
| `agentage.parts.store.kind`              | `postgres`, `signoz`, `git`, `clickhouse`                                        | required             | The store kind.                                                                                                                                                |
| `agentage.icon`                          | string up to 64 characters                                                       |                      | A lucide icon name for the extension.                                                                                                                          |
| `agentage.color`                         | `amber`, `blue`, `green`, `violet`, `red`, `cyan`, `pink`, `slate`               |                      | The color of the extension icon.                                                                                                                               |
| `agentage.app`                           | object                                                                           |                      | The nav row of the app part. Comes with `parts.app`.                                                                                                           |
| `agentage.app.title`                     | string 1 to 40 characters                                                        | required             | The text of the nav row.                                                                                                                                       |
| `agentage.app.icon`                      | string up to 64 characters                                                       |                      | A lucide icon name, else `agentage.icon`.                                                                                                                      |
| `agentage.app.order`                     | integer 0 to 10000                                                               | `1000`               | Sorts the nav rows, then the title does. A high value puts the row last.                                                                                       |
| `agentage.app.nav`                       | list (up to 40) of object                                                        |                      | Entries under the nav row, shown before the app opens: items, or groups of items.                                                                              |
| `agentage.app.nav[].title`               | string 1 to 40 characters                                                        | required             | The text of the entry.                                                                                                                                         |
| `agentage.app.nav[].path`                | string up to 200 characters                                                      | required in its form | The page, relative to `/<id>/`: segments of `A-Z a-z 0-9 . _ ~ -`, never `.` or `..`.                                                                          |
| `agentage.app.nav[].icon`                | string up to 64 characters                                                       |                      | A lucide icon name.                                                                                                                                            |
| `agentage.app.nav[].items`               | list (1 to 100) of object                                                        | required in its form | The pages of the group, one level in: a group holds no group, no `path` and no `icon`.                                                                         |
| `agentage.app.nav[].items[].title`       | string 1 to 40 characters                                                        | required             | The text of the entry.                                                                                                                                         |
| `agentage.app.nav[].items[].path`        | string up to 200 characters                                                      | required             | The page, relative to `/<id>/`: segments of `A-Z a-z 0-9 . _ ~ -`, never `.` or `..`.                                                                          |
| `agentage.app.nav[].items[].icon`        | string up to 64 characters                                                       |                      | A lucide icon name.                                                                                                                                            |
| `agentage.app.pages`                     | list (up to 200) of string up to 200 characters                                  |                      | Pages with no nav row: `/theming`, or `/components/*` for all below. With the key, any path outside the root, `nav` and this list is a 404.                    |
| `agentage.app.pinned`                    | boolean                                                                          | `false`              | Lists the row in the first group of the left panel, above Apps.                                                                                                |
| `agentage.app.settings`                  | object                                                                           |                      | The app's own settings page: an entry under Extensions in the settings dialog.                                                                                 |
| `agentage.app.settings.title`            | string 1 to 40 characters                                                        |                      | The entry text, else the app title.                                                                                                                            |
| `agentage.app.settings.path`             | string up to 200 characters                                                      | required             | The page, relative to `/<id>/`, with the rules of a nav path.                                                                                                  |
| `agentage.app.shell`                     | list (up to 1) of `extensions`                                                   |                      | Gives the app the user's extension switches. Only for the id `marketplace` in an `@agentage/` package.                                                         |
| `agentage.commands`                      | list (1 or more) of object                                                       |                      | The terminal commands. Comes with `parts.cli`.                                                                                                                 |
| `agentage.commands[].name`               | string up to 32 characters                                                       | required             | The command: a lowercase letter, then lowercase letters, digits or `-`. Unique.                                                                                |
| `agentage.commands[].summary`            | string 1 to 120 characters                                                       | required             | One line for the help text.                                                                                                                                    |
| `agentage.commands[].args`               | list of object                                                                   |                      | The arguments, in the order of their positions.                                                                                                                |
| `agentage.commands[].args[].name`        | string up to 32 characters                                                       | required             | The argument: `ctx.args.<name>` and the option `--<name>`.                                                                                                     |
| `agentage.commands[].args[].type`        | `string`, `integer`, `number`, `boolean`                                         | required             | The value is parsed to this type. A boolean is a flag only.                                                                                                    |
| `agentage.commands[].args[].required`    | boolean                                                                          | `true`               | `false` allows a missing value. An absent boolean is always `false`.                                                                                           |
| `agentage.commands[].args[].description` | string 1 to 200 characters                                                       |                      | Text for the help of the command.                                                                                                                              |
| `agentage.settings`                      | map of `<key>` to object                                                         |                      | Config values by key, such as `echo.prefix`. `shared.<key>` is one value for all.                                                                              |
| `agentage.settings.<key>.type`           | `string`, `integer`, `number`, `boolean`                                         | required             | The type of the value.                                                                                                                                         |
| `agentage.settings.<key>.default`        | string or number or boolean                                                      | required             | The value when the host sets none. It fits `type` and `enum`.                                                                                                  |
| `agentage.settings.<key>.enum`           | list (1 or more) of string                                                       |                      | The only values allowed.                                                                                                                                       |
| `agentage.settings.<key>.description`    | string 1 to 200 characters                                                       |                      | What the setting does.                                                                                                                                         |
| `agentage.settings.<key>.share`          | `read`                                                                           |                      | Other extensions may read the value (`uses`).                                                                                                                  |
| `agentage.secrets`                       | list of string up to 48 characters or string up to 55 characters or object       |                      | Names, never values. A plain name is mounted in every part but `ui`.                                                                                           |
| `agentage.secrets[].name`                | string up to 48 characters or string up to 55 characters                         | required             | The secret name, such as `api-token`, or `shared.<name>` for one value for all.                                                                                |
| `agentage.secrets[].parts`               | list (1 or more) of `pages`, `api`, `mcp`, `worker`                              |                      | Mounts the secret in these parts only, else in every part but `ui`.                                                                                            |
| `agentage.secrets[].share`               | `read`                                                                           |                      | Other extensions may read the value (`uses`).                                                                                                                  |
| `agentage.databases`                     | map of `<key>` to object                                                         |                      | Own databases by name (lowercase letters, digits, `-`), opened with `ctx.db(name)`.                                                                            |
| `agentage.databases.<key>.share`         | `read`, `write`                                                                  |                      | Other extensions may read, or read and write (`uses`). A global database: `read` only.                                                                         |
| `agentage.databases.<key>.type`          | `sqlite`, `postgres`, `git` or object                                            | `"sqlite"`           | One engine for every host, or one for each host kind.                                                                                                          |
| `agentage.databases.<key>.type.local`    | `sqlite`, `postgres`, `git`                                                      | required             | The engine on a machine.                                                                                                                                       |
| `agentage.databases.<key>.type.cloud`    | `sqlite`, `postgres`, `git`                                                      | required             | The engine on a cloud host.                                                                                                                                    |
| `agentage.databases.<key>.global`        | boolean                                                                          | `false`              | One database for all users. `false`: the data belongs to users.                                                                                                |
| `agentage.databases.<key>.force`         | boolean                                                                          | `false`              | A cloud `git` database only: a push may replace `refs/heads/main` of its own repo, never of a named repo.                                                      |
| `agentage.uses`                          | object                                                                           |                      | What the extension reads from other extensions.                                                                                                                |
| `agentage.uses.settings`                 | list of string up to 97 characters                                               |                      | `<owner>.<setting key>`.                                                                                                                                       |
| `agentage.uses.secrets`                  | list of string up to 81 characters                                               |                      | `<owner>.<secret name>`.                                                                                                                                       |
| `agentage.uses.databases`                | list of string up to 71 characters                                               |                      | `<owner>.<database>`, with `:write` at the end to change data.                                                                                                 |
| `agentage.system`                        | boolean or object                                                                | `false`              | Work with no caller. `true`: global data only. The object asks for a grant, so a worker can call `ctx.runAs`.                                                  |
| `agentage.system.scopes`                 | list (1 or more) of string                                                       | required             | `<id>:read` or `<id>:write` of the own id. Never `admin`, no repeat.                                                                                           |
| `agentage.system.parts`                  | list (1 or more) of `pages`, `ui`, `app`, `api`, `mcp`, `worker`, `cli`, `store` | `["worker"]`         | The parts that get the grant. Only `worker` is accepted today.                                                                                                 |
| `agentage.hostData`                      | map of `<key>` to string 10 to 200 characters                                    |                      | Store tables that name a user but hold host data, each with the reason. The rule `data-store-user` then does not warn.                                         |

<!-- end manifest-keys -->

## Rules across keys

`agentage extension check` and the host also refuse a manifest that breaks one of these rules.

| Keys                    | Rule                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `parts.cli`, `commands` | Both or none.                                                                               |
| `parts.app`, `app`      | Both or none.                                                                               |
| `settings`              | The key `mcp.listing` needs `parts.mcp`. The key `shared` is refused: write `shared.<key>`. |
| `secrets`               | Names are unique, also in camelCase. `parts` names only parts that the extension has.       |
| `uses`                  | An entry names another extension once. It never names the extension itself or `shared`.     |
| `system.parts`          | Each part is on in `parts`. `api` and `mcp` answer a user, so they are refused.             |
| `name`                  | A first-party id, such as `memory` or `docs`, needs an `@agentage/` package.                |

An app host or a cli refuses a manifest with a key that its kit does not know. Release the kit to the hosts and the cli before an extension uses a new key.

## Command arguments

One entry of `agentage.commands` is one terminal command. The kit parses its `args`:

- The user gives a value by position, in the order of `args`, or as `--<name> <value>`.
- A boolean is a flag (`--loud`), never a position.
- An argument is required, except with `"required": false` or the type `boolean`.
- `--json` and `--help` (`-h`) belong to the kit.
- A missing argument, a wrong type, an unknown option or a value too many is a usage error, exit code 2.
