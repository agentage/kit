const row = (by, text) => ({ by, text });
const service = 'estate';
const internal = 'internal';

// The hand columns of docs/environment.md: who sets a name, and what it means.
export const MEANINGS = {
  AGENTAGE_ACTOR_KEY_FILE: row(
    'estate',
    'The file with the actor key that `runAs` of a worker needs. [part-image.md](part-image.md)'
  ),
  AGENTAGE_AGENT_API_KEY: row(
    'user',
    'The key of the model API, for the engine `own-key`. It is never logged or stored.'
  ),
  AGENTAGE_AGENT_BASE_URL: row(
    'user',
    'The address of the model API, for the engines `own-key` and `local`.'
  ),
  AGENTAGE_AGENT_ENGINE: row(
    'user',
    'The engine of agent runs, `copilot` by default. [daemon.md](daemon.md)'
  ),
  AGENTAGE_AGENT_MODEL: row('user', 'The model name, for the engines `own-key` and `local`.'),
  AGENTAGE_AUDIENCE: row(
    'estate',
    'The host that a user token is valid for: one host, or `*.{domain}`.'
  ),
  AGENTAGE_CLOCK_RATE: row(
    internal,
    'Tests only: how many times faster the clock of the worker runs, 1 to 3600.'
  ),
  AGENTAGE_CORE_URL: row(
    'estate',
    'The origin of the core host: the target of the remote rows, and the value of `{core}` in a setting.'
  ),
  AGENTAGE_DATA_BODY_BUDGET_MB: row(service, 'The request bytes that may be in flight.'),
  AGENTAGE_DATA_BODY_TIMEOUT_MS: row(service, 'The time that a request body may take to arrive.'),
  AGENTAGE_DATA_DIR: row(
    'estate, daemon',
    'The data folder: of the store in an extension, of all users in the data service.'
  ),
  AGENTAGE_DATA_FILE: row(service, 'The path of `data.json`, the list of services and databases.'),
  AGENTAGE_DATA_GIT_MEMORY_MB: row(service, 'The kernel data limit of each git process.'),
  AGENTAGE_DATA_GIT_PROCESSES: row(service, 'The git processes at once.'),
  AGENTAGE_DATA_GIT_PUSH_BYTES: row(service, 'The largest push.'),
  AGENTAGE_DATA_GIT_REPO_BYTES: row(service, 'The largest size of all repos of one git database.'),
  AGENTAGE_DATA_KEYS_DIR: row(service, 'The folder with one service key file for each service.'),
  AGENTAGE_DATA_KEY_FILE: row(
    'estate',
    'The file with the service key of this extension, for `ctx.db()`.'
  ),
  AGENTAGE_DATA_MAX_CONNECTIONS: row(service, 'The connections at once.'),
  AGENTAGE_DATA_MIGRATE_KEYS_DIR: row(
    service,
    'The folder with one migrate key file for each service.'
  ),
  AGENTAGE_DATA_MIGRATE_KEY_FILE: row(
    'estate',
    'The file with the migrate key of this extension, for its migrate job.'
  ),
  AGENTAGE_DATA_OPS_SOCKET: row(
    service,
    'The path of the socket of the [operator commands](data-operator.md).'
  ),
  AGENTAGE_DATA_PG_MIGRATE: row(service, '`off` refuses migrations of `postgres` databases.'),
  AGENTAGE_DATA_SECRETS_DIR: row(service, 'The folder with the postgres logins.'),
  AGENTAGE_DATA_SQLITE_FILE_BYTES: row(service, 'The largest SQLite file.'),
  AGENTAGE_DATA_SQLITE_HEAP_MB: row(service, 'The heap of each SQLite process.'),
  AGENTAGE_DATA_SQLITE_MEMORY_MB: row(service, 'The kernel data limit of each SQLite process.'),
  AGENTAGE_DATA_SQLITE_PROCESSES: row(service, 'The SQLite processes beside the service.'),
  AGENTAGE_DATA_TEST_NO_CAP: row(internal, 'Tests only: `1` turns off the kernel data limit.'),
  AGENTAGE_DATA_URL: row(
    'estate',
    'The address of the [data service](data-service.md) of the app host.'
  ),
  AGENTAGE_DB_OPEN: row(
    internal,
    'JSON of the SQLite database that a database process opens. The parent process sets it.'
  ),
  AGENTAGE_DEV_ACTOR_EXT: row(
    internal,
    'Set by `up` for its dev issuer: the id of the extension that may use `runAs`.'
  ),
  AGENTAGE_DEV_ACTOR_KEY_FILE: row(
    internal,
    'Set by `up` for its dev issuer: the file with the actor key.'
  ),
  AGENTAGE_DEV_GRANTS_FILE: row(
    internal,
    'Set by `up` for its dev issuer: the file with the worker grants.'
  ),
  AGENTAGE_DEV_ISSUER: row(
    internal,
    'Set by `up` for the `ui` part: the dev issuer that the widget harness may reach.'
  ),
  AGENTAGE_DRAIN_MS: row(
    'estate',
    'How long a stop may wait for open requests, `10000` by default.'
  ),
  AGENTAGE_EXCHANGE_ALL: row(
    'estate',
    '`1`: the router exchanges every credential. [apphost.md](apphost.md)'
  ),
  AGENTAGE_EXCHANGE_BUDGET: row(
    'estate',
    'The exchange calls of one router in 15 minutes, `3000` by default.'
  ),
  AGENTAGE_EXTENSION_DIR: row(
    'estate, daemon',
    'The folder of the package, the current folder by default.'
  ),
  AGENTAGE_GIT_FOLDERS: row(
    internal,
    'JSON of the folder of each git database, by name. The daemon sets it for a child.'
  ),
  AGENTAGE_HOST_AUTH: row(
    'operator',
    '`off`: the one container runs with no token check. For a local run only.'
  ),
  AGENTAGE_HOST_BIND: row(
    'image',
    '`all`: listen on every address. Any other value is loopback only.'
  ),
  AGENTAGE_IMAGE: row(
    'image',
    'The name of the image, for the discovery document when there is no build record.'
  ),
  AGENTAGE_INSTALLATION_FILE: row(
    'estate',
    'The path of [`installation.json`](installation.md), `/run/agentage/installation.json` by default.'
  ),
  AGENTAGE_ISSUER: row(
    'estate',
    'The `https` origin of the sign-in service that signs the user tokens.'
  ),
  AGENTAGE_LOCAL_DB_DIR: row(
    internal,
    'Set by `up --docker`: the folder of the databases of each user.'
  ),
  AGENTAGE_LOCAL_DB_POSTGRES: row(
    internal,
    'Set by `up --docker`: `on` in the one part that serves postgres databases.'
  ),
  AGENTAGE_MAIN_URL: row(
    'estate',
    'The `http` origin of the main service of the extension: a service name or loopback, no path.'
  ),
  AGENTAGE_ORIGIN: row(
    'estate, daemon',
    'The public origin of the extension (`ctx.extension.origin`).'
  ),
  AGENTAGE_PARTS: row(
    'estate',
    'A list of `api`, `mcp`, `worker`: the parts that this process runs. Unset: all of them.'
  ),
  AGENTAGE_RECORD_FILE: row(
    'estate',
    'The path of the build record, `/run/agentage/agentage-extension.json` by default.'
  ),
  AGENTAGE_ROUTER_KEY_FILE: row(
    'estate',
    'The file with the key that the router sends to the sign-in service on an exchange.'
  ),
  AGENTAGE_RUN_DIR: row(
    'daemon',
    'The run folder of the extension: it holds the lock of the store.'
  ),
  AGENTAGE_SECRETS_DIR: row(
    'estate, daemon',
    'The folder with one file for each declared secret, `/run/secrets` by default.'
  ),
  AGENTAGE_SETTINGS: row(
    'estate, daemon',
    'JSON of setting values, over the defaults of the manifest.'
  ),
  AGENTAGE_SHARED_SETTINGS: row(
    'daemon',
    'JSON of the shared and the used setting values, by qualified name.'
  ),
  AGENTAGE_STORE_OPEN_MS: row(
    'estate, daemon',
    'How long the store may take to open, `120000` by default.'
  ),
  AGENTAGE_STORE_URL: row('estate', 'The URL of the postgres store of a part image.'),
  AGENTAGE_STORE_URL_FILE: row('estate', 'The file with the URL of the store.'),
  AGENTAGE_UPSTREAMS_FILE: row(
    'estate',
    'The path of the list of part addresses for the router, `/run/agentage/upstreams.json` by default.'
  ),
  AGENTAGE_URL: row('estate', 'The `https` origin of the app host.'),
  AGENTAGE_USER_SUB: row(
    'daemon',
    'The id of the user who is signed in on the machine: a loopback request acts as this user.'
  ),
  AGENTAGE_WORK_DIR: row('estate, daemon', 'The work folder of the worker part (`ctx.work`).'),
  AGENTAGE_WORKER_URL: row(
    'estate',
    'The `http` origin of the own worker, where the main service forwards the requests to its agents.'
  ),
};
