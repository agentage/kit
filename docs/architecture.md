# How the packages fit together

The kit is one repo with ten packages. Six are public on npm. The other four are built into an image or into another package. This page says what runs where, and who calls whom.

## Who calls whom

```mermaid
flowchart LR
  user[Browser, AI client, CLI] --> host
  subgraph apphost[App host]
    host[Router or local daemon<br/>packages/apphost]
    shell[Shell page<br/>shell-dashboard, shell-docs]
    subgraph ext[Extension, built with packages/extension]
      parts[pages, app, ui, api, mcp]
      worker[worker]
    end
    data[Data service<br/>packages/data]
  end
  auth[Sign-in service]
  core[Core or another host]
  host -->|serves| shell
  host -->|forwards| parts
  host -->|exchanges the credential| auth
  host -->|remote rows| core
  parts -->|ctx.db| data
  worker -->|ctx.db as a user| data
  worker -->|runAs token, cloud only| auth
```

- The **router** of a cloud host reads [installation.json](installation.md) and forwards each path to a container of an extension. It changes the credential of the user into a short token for that one extension.
- The **local daemon** is the same package on your machine. It runs one child process for each extension, and it answers `ctx.db()` itself: there is no data service on a machine.
- A **shell** is a built page. The host serves it at `/`, and it loads the app part of each extension in the browser. The app part calls its own api part through the host.
- An **extension** has [parts](parts.md). A part reads [ctx](ctx.md), never the environment.
- The **data service** holds the databases of the users of one cloud host. Only the extensions of that host call it. See [data-service.md](data-service.md).
- The **core host** is the one cloud host of an estate that other hosts ask for shared apis. A **remote row** of [installation.json](installation.md#keys) names an api of core or of another host of the same site: the router forwards `/api/<id>/*` there.
- The **sign-in service** signs the user tokens. It is not in this repo. In the cloud, a worker that calls `ctx.runAs` sends its actor key to this service and gets a token of the user (`actor-client.ts` in `packages/extension/src/auth`). On a machine it asks for no token: the daemon adds the signed-in user to each database call (`run-as-local.ts`).
- The **cli** (`agentage`, in [agentage/cli](https://github.com/agentage/cli)) bundles the daemon and the build tool. It creates, checks, runs and releases an extension.

## The packages

| Package                                                    | Ships as           | What it is                                                          | Used by                                     |
| ---------------------------------------------------------- | ------------------ | ------------------------------------------------------------------- | ------------------------------------------- |
| [`extension`](../packages/extension/README.md)             | npm                | The kit: the parts, `ctx`, the manifest, the build tool and `check` | an extension, `apphost`, `data`, the cli    |
| [`apphost`](../packages/apphost/README.md)                 | npm, image         | The app host program: the local daemon and the cloud router         | the cli, the images of cloud hosts          |
| [`shell-dashboard`](../packages/shell-dashboard/README.md) | npm                | The dashboard shell                                                 | `apphost`                                   |
| [`shell-docs`](../packages/shell-docs/README.md)           | npm                | The docs shell                                                      | `apphost`                                   |
| [`widget`](../packages/widget/README.md)                   | npm                | React widgets as custom elements, for the `ui` part                 | an extension with a `ui` part               |
| [`identity`](../packages/identity/README.md)               | npm                | Sign-in and a one-hour part token in a browser page                 | a page that is not in a shell               |
| [`data`](../packages/data/README.md)                       | image              | The data service of one cloud host                                  | a cloud host                                |
| [`app`](../packages/app/README.md)                         | inside `extension` | The hooks of an app part, `@agentage/extension/app`                 | an extension with an `app` part, the shells |
| [`logs`](../packages/logs/README.md)                       | inside `extension` | The log line and its rows, `@agentage/extension/logs`               | `extension`                                 |
| [`shell-core`](../packages/shell-core/README.md)           | inside the shells  | The source that the two shells share                                | `shell-dashboard`, `shell-docs`             |

`template/` is not a package: `agentage extension create` copies it into a new repo.
