# Environment variables

Each `AGENTAGE_*` name that the packages of the kit read or set. An author of an extension sets none of them: a part reads `ctx`, never `process.env`.

"Set by" says who gives the value: the estate that runs the containers, the local daemon, the user of the local daemon, the image build, or the operator who starts a container by hand. An `internal` name is not a contract: the kit sets it for its own processes, and it can change in each version.

The detail of a name is on the page of its program: [part-image.md](part-image.md), [data-service.md](data-service.md), [apphost.md](apphost.md) and [daemon.md](daemon.md).

`npm run docs` writes the names from the source, and the test of the scripts fails when a name has no meaning. `agentage extension up` also reads `AGENTAGE_SECRET_<NAME>`, the value of one declared secret for the local stack.

The acceptance script of the template (`npm run accept`, [template/docs/run-locally.md](../template/docs/run-locally.md)) reads `AGENTAGE_BIN` and `AGENTAGE_DAEMON_PORT`, and it sets `AGENTAGE_CONFIG_DIR` and `AGENTAGE_DAEMON_PORT` for the cli that it starts. The cli reads these two names, not a package of the kit, so the table below does not list them.

<!-- generated env-names: npm run docs -->

| Name                              | Package                  | Set by         | Meaning                                                                                             |
| --------------------------------- | ------------------------ | -------------- | --------------------------------------------------------------------------------------------------- |
| `AGENTAGE_ACTOR_KEY_FILE`         | extension                | estate         | The file with the actor key that `runAs` of a worker needs. [part-image.md](part-image.md)          |
| `AGENTAGE_AGENT_API_KEY`          | apphost                  | user           | The key of the model API, for the engine `own-key`. It is never logged or stored.                   |
| `AGENTAGE_AGENT_BASE_URL`         | apphost                  | user           | The address of the model API, for the engines `own-key` and `local`.                                |
| `AGENTAGE_AGENT_ENGINE`           | apphost, extension       | user           | The engine of agent runs, `copilot` by default. [daemon.md](daemon.md)                              |
| `AGENTAGE_AGENT_MODEL`            | apphost                  | user           | The model name, for the engines `own-key` and `local`.                                              |
| `AGENTAGE_AUDIENCE`               | data, extension          | estate         | The host that a user token is valid for: one host, or `*.{domain}`.                                 |
| `AGENTAGE_CLOCK_RATE`             | apphost, extension       | internal       | Tests only: how many times faster the clock of the worker runs, 1 to 3600.                          |
| `AGENTAGE_CORE_URL`               | apphost, extension       | estate         | The origin of the core host: the target of the remote rows, and the value of `{core}` in a setting. |
| `AGENTAGE_DATA_BODY_BUDGET_MB`    | data                     | estate         | The request bytes that may be in flight.                                                            |
| `AGENTAGE_DATA_BODY_TIMEOUT_MS`   | data                     | estate         | The time that a request body may take to arrive.                                                    |
| `AGENTAGE_DATA_DIR`               | data, extension          | estate, daemon | The data folder: of the store in an extension, of all users in the data service.                    |
| `AGENTAGE_DATA_FILE`              | data                     | estate         | The path of `data.json`, the list of services and databases.                                        |
| `AGENTAGE_DATA_GIT_MEMORY_MB`     | data                     | estate         | The kernel data limit of each git process.                                                          |
| `AGENTAGE_DATA_GIT_PROCESSES`     | data                     | estate         | The git processes at once.                                                                          |
| `AGENTAGE_DATA_GIT_PUSH_BYTES`    | data                     | estate         | The largest push.                                                                                   |
| `AGENTAGE_DATA_GIT_REPO_BYTES`    | data                     | estate         | The largest size of all repos of one git database.                                                  |
| `AGENTAGE_DATA_KEYS_DIR`          | data                     | estate         | The folder with one service key file for each service.                                              |
| `AGENTAGE_DATA_KEY_FILE`          | extension                | estate         | The file with the service key of this extension, for `ctx.db()`.                                    |
| `AGENTAGE_DATA_MAX_CONNECTIONS`   | data                     | estate         | The connections at once.                                                                            |
| `AGENTAGE_DATA_MIGRATE_KEYS_DIR`  | data                     | estate         | The folder with one migrate key file for each service.                                              |
| `AGENTAGE_DATA_MIGRATE_KEY_FILE`  | extension                | estate         | The file with the migrate key of this extension, for its migrate job.                               |
| `AGENTAGE_DATA_OPS_SOCKET`        | data                     | estate         | The path of the socket of the [operator commands](data-operator.md).                                |
| `AGENTAGE_DATA_PG_MIGRATE`        | data                     | estate         | `off` refuses migrations of `postgres` databases.                                                   |
| `AGENTAGE_DATA_SECRETS_DIR`       | data                     | estate         | The folder with the postgres logins.                                                                |
| `AGENTAGE_DATA_SQLITE_FILE_BYTES` | data, extension          | estate         | The largest SQLite file.                                                                            |
| `AGENTAGE_DATA_SQLITE_HEAP_MB`    | data                     | estate         | The heap of each SQLite process.                                                                    |
| `AGENTAGE_DATA_SQLITE_MEMORY_MB`  | data                     | estate         | The kernel data limit of each SQLite process.                                                       |
| `AGENTAGE_DATA_SQLITE_PROCESSES`  | data                     | estate         | The SQLite processes beside the service.                                                            |
| `AGENTAGE_DATA_TEST_NO_CAP`       | data                     | internal       | Tests only: `1` turns off the kernel data limit.                                                    |
| `AGENTAGE_DATA_URL`               | extension                | estate         | The address of the [data service](data-service.md) of the app host.                                 |
| `AGENTAGE_DB_OPEN`                | extension                | internal       | JSON of the SQLite database that a database process opens. The parent process sets it.              |
| `AGENTAGE_DEV_ACTOR_EXT`          | extension                | internal       | Set by `up` for its dev issuer: the id of the extension that may use `runAs`.                       |
| `AGENTAGE_DEV_ACTOR_KEY_FILE`     | extension                | internal       | Set by `up` for its dev issuer: the file with the actor key.                                        |
| `AGENTAGE_DEV_GRANTS_FILE`        | extension                | internal       | Set by `up` for its dev issuer: the file with the worker grants.                                    |
| `AGENTAGE_DEV_ISSUER`             | extension                | internal       | Set by `up` for the `ui` part: the dev issuer that the widget harness may reach.                    |
| `AGENTAGE_DRAIN_MS`               | extension                | estate         | How long a stop may wait for open requests, `10000` by default.                                     |
| `AGENTAGE_EXCHANGE_ALL`           | apphost                  | estate         | `1`: the router exchanges every credential. [apphost.md](apphost.md)                                |
| `AGENTAGE_EXCHANGE_BUDGET`        | apphost                  | estate         | The exchange calls of one router in 15 minutes, `3000` by default.                                  |
| `AGENTAGE_EXTENSION_DIR`          | extension                | estate, daemon | The folder of the package, the current folder by default.                                           |
| `AGENTAGE_GIT_FOLDERS`            | extension                | internal       | JSON of the folder of each git database, by name. The daemon sets it for a child.                   |
| `AGENTAGE_HOST_AUTH`              | extension                | operator       | `off`: the one container runs with no token check. For a local run only.                            |
| `AGENTAGE_HOST_BIND`              | extension                | image          | `all`: listen on every address. Any other value is loopback only.                                   |
| `AGENTAGE_IMAGE`                  | extension                | image          | The name of the image, for the discovery document when there is no build record.                    |
| `AGENTAGE_INSTALLATION_FILE`      | apphost                  | estate         | The path of [`installation.json`](installation.md), `/run/agentage/installation.json` by default.   |
| `AGENTAGE_ISSUER`                 | apphost, data, extension | estate         | The `https` origin of the sign-in service that signs the user tokens.                               |
| `AGENTAGE_LOCAL_DB_DIR`           | extension                | internal       | Set by `up --docker`: the folder of the databases of each user.                                     |
| `AGENTAGE_LOCAL_DB_POSTGRES`      | extension                | internal       | Set by `up --docker`: `on` in the one part that serves postgres databases.                          |
| `AGENTAGE_MAIN_URL`               | extension                | estate         | The `http` origin of the main service of the extension: a service name or loopback, no path.        |
| `AGENTAGE_ORIGIN`                 | extension                | estate, daemon | The public origin of the extension (`ctx.extension.origin`).                                        |
| `AGENTAGE_PARTS`                  | extension                | estate         | A list of `api`, `mcp`, `worker`: the parts that this process runs. Unset: all of them.             |
| `AGENTAGE_RECORD_FILE`            | extension                | estate         | The path of the build record, `/run/agentage/agentage-extension.json` by default.                   |
| `AGENTAGE_ROUTER_KEY_FILE`        | apphost                  | estate         | The file with the key that the router sends to the sign-in service on an exchange.                  |
| `AGENTAGE_RUN_DIR`                | apphost, extension       | daemon         | The run folder of the extension: it holds the lock of the store.                                    |
| `AGENTAGE_SECRETS_DIR`            | extension                | estate, daemon | The folder with one file for each declared secret, `/run/secrets` by default.                       |
| `AGENTAGE_SETTINGS`               | extension                | estate, daemon | JSON of setting values, over the defaults of the manifest.                                          |
| `AGENTAGE_SHARED_SETTINGS`        | extension                | daemon         | JSON of the shared and the used setting values, by qualified name.                                  |
| `AGENTAGE_STORE_OPEN_MS`          | extension                | estate, daemon | How long the store may take to open, `120000` by default.                                           |
| `AGENTAGE_STORE_URL`              | extension                | estate         | The URL of the postgres store of a part image.                                                      |
| `AGENTAGE_STORE_URL_FILE`         | extension                | estate         | The file with the URL of the store.                                                                 |
| `AGENTAGE_UPSTREAMS_FILE`         | apphost                  | estate         | The path of the list of part addresses for the router, `/run/agentage/upstreams.json` by default.   |
| `AGENTAGE_URL`                    | apphost                  | estate         | The `https` origin of the app host.                                                                 |
| `AGENTAGE_USER_SUB`               | extension                | daemon         | The id of the user who is signed in on the machine: a loopback request acts as this user.           |
| `AGENTAGE_WORKER_URL`             | extension                | estate         | The `http` origin of the own worker, where the main service forwards the requests to its agents.    |
| `AGENTAGE_WORK_DIR`               | extension                | estate, daemon | The work folder of the worker part (`ctx.work`).                                                    |

<!-- end env-names -->
