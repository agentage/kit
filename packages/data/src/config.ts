import { z } from 'zod';
import { buildInfoFromEnv } from '@agentage/extension/internal';

export type Env = Readonly<Record<string, string | undefined>>;

const count = (max: number) =>
  z
    .string()
    .regex(/^\d{1,12}$/, 'a whole number')
    .transform(Number)
    .pipe(z.number().min(1).max(max));

const PathSchema = z.string().startsWith('/', { message: 'an absolute path' });

const EnvSchema = z.object({
  PORT: z
    .string()
    .regex(/^\d{1,5}$/, 'a port number')
    .transform(Number)
    .pipe(z.number().max(65535))
    .default(8080),
  AGENTAGE_DATA_FILE: PathSchema,
  AGENTAGE_DATA_DIR: PathSchema.default('/data'),
  AGENTAGE_DATA_KEYS_DIR: PathSchema.default('/run/secrets/callers'),
  AGENTAGE_DATA_MIGRATE_KEYS_DIR: PathSchema.default('/run/secrets/migrate'),
  // The postgres logins (pg-logins.ts): owner/<service>, app/<service> and guard in it.
  AGENTAGE_DATA_SECRETS_DIR: PathSchema.default('/run/secrets'),
  // The socket of the operator commands to this process (ops-socket.ts): a file in the container.
  AGENTAGE_DATA_OPS_SOCKET: PathSchema.default('/tmp/agentage-data-ops.sock'),
  // The postgres migrate route: on. Each file ends with the catalog check, so a file that breaks the rule
  // rolls back. `off` refuses the route.
  AGENTAGE_DATA_PG_MIGRATE: z.enum(['on', 'off']).default('on'),
  AGENTAGE_ISSUER: z
    .url({ protocol: /^https$/ })
    .refine((v) => new URL(v).origin === v, 'an https origin with no path or trailing slash'),
  AGENTAGE_AUDIENCE: z.string().min(1),
  AGENTAGE_DATA_SQLITE_PROCESSES: count(256).default(4),
  // The kernel data limit (RLIMIT_DATA) of each SQLite process; by default the most that fits 1 GiB.
  AGENTAGE_DATA_SQLITE_MEMORY_MB: count(4096).optional(),
  // Only a test on a platform with no /proc and no RLIMIT_DATA sets it: no cap and no watch there.
  AGENTAGE_DATA_TEST_NO_CAP: z.enum(['1']).optional(),
  AGENTAGE_DATA_SQLITE_HEAP_MB: count(4096).default(64),
  // The parent's budget of request bytes in flight; the caller must send a Content-Length.
  AGENTAGE_DATA_BODY_BUDGET_MB: count(1024).default(16),
  AGENTAGE_DATA_BODY_TIMEOUT_MS: count(600_000).default(30_000),
  AGENTAGE_DATA_MAX_CONNECTIONS: count(100_000).default(512),
  AGENTAGE_DATA_SQLITE_FILE_BYTES: count(2 ** 40).default(2 ** 30),
  // Git: processes at once, the kernel data limit of each, the repo quota and the push cap (spec 3.5).
  AGENTAGE_DATA_GIT_PROCESSES: count(64).default(4),
  AGENTAGE_DATA_GIT_MEMORY_MB: count(4096).default(64),
  AGENTAGE_DATA_GIT_REPO_BYTES: count(2 ** 40).default(2 ** 30),
  AGENTAGE_DATA_GIT_PUSH_BYTES: count(2 ** 40).default(100 * 2 ** 20),
  VERSION: z
    .string()
    .regex(/^\d+\.\d+\.\d+/)
    .default('0.0.0'),
});

// The service; one shared copy of node's code (each process maps it); 16 MiB values need 208 MB.
const [RAM_MB, SERVICE_MB, SHARED_MB, MAX_CAP_MB, MIN_CAP_MB] = [1024, 128, 64, 208, 128];
// Resident file pages (node's code, about 45 MB) are over the data limit: the watch allows them.
export const FILE_MB = 48;
// Reply bytes the parent builds at one time (a reply is 16 MiB at most).
const REPLY_MB = 24;

const capOf = (processes: number, set?: number) => {
  const cap =
    set ?? Math.min(MAX_CAP_MB, Math.floor((RAM_MB - SERVICE_MB - SHARED_MB) / processes));
  const worst = processes * cap + SERVICE_MB + SHARED_MB;
  if (cap < MIN_CAP_MB || worst > RAM_MB)
    throw new Error(
      `data service settings refused: ${processes} processes of ${cap} MB need ${worst} MB of ${RAM_MB}`
    );
  return cap;
};

export const issuesOf = (error: z.ZodError): string =>
  error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');

// Every setting from the env; a bad one stops the start with each problem named.
export const configFromEnv = (env: Env) => {
  const read = EnvSchema.safeParse(env);
  if (!read.success) throw new Error(`data service settings refused: ${issuesOf(read.error)}`);
  const { PORT: port, VERSION: version, AGENTAGE_DATA_FILE: dataFile } = read.data;
  const [issuer, audience] = [read.data.AGENTAGE_ISSUER, read.data.AGENTAGE_AUDIENCE];
  const [keysDir, dataDir] = [read.data.AGENTAGE_DATA_KEYS_DIR, read.data.AGENTAGE_DATA_DIR];
  const migrateKeysDir = read.data.AGENTAGE_DATA_MIGRATE_KEYS_DIR;
  const build: { commit: string; buildTime: string } = buildInfoFromEnv(env);
  const processes = read.data.AGENTAGE_DATA_SQLITE_PROCESSES;
  const sqlite = {
    processes,
    capMb: capOf(processes, read.data.AGENTAGE_DATA_SQLITE_MEMORY_MB),
    heapMb: read.data.AGENTAGE_DATA_SQLITE_HEAP_MB,
    fileBytes: read.data.AGENTAGE_DATA_SQLITE_FILE_BYTES,
    noCap: read.data.AGENTAGE_DATA_TEST_NO_CAP === '1',
  };
  const limits = {
    bodyBytes: read.data.AGENTAGE_DATA_BODY_BUDGET_MB * 2 ** 20,
    bodyMs: read.data.AGENTAGE_DATA_BODY_TIMEOUT_MS,
    replyBytes: REPLY_MB * 2 ** 20,
    maxConnections: read.data.AGENTAGE_DATA_MAX_CONNECTIONS,
  };
  const paths = {
    dataFile,
    dataDir,
    keysDir,
    migrateKeysDir,
    secretsDir: read.data.AGENTAGE_DATA_SECRETS_DIR,
    opsSocket: read.data.AGENTAGE_DATA_OPS_SOCKET,
  };
  const git = {
    processes: read.data.AGENTAGE_DATA_GIT_PROCESSES,
    memoryMb: read.data.AGENTAGE_DATA_GIT_MEMORY_MB,
    repoBytes: read.data.AGENTAGE_DATA_GIT_REPO_BYTES,
    pushBytes: read.data.AGENTAGE_DATA_GIT_PUSH_BYTES,
  };
  const pgMigrate = read.data.AGENTAGE_DATA_PG_MIGRATE === 'on';
  return { port, version, ...paths, build, issuer, audience, sqlite, limits, git, pgMigrate };
};

export type DataConfig = ReturnType<typeof configFromEnv>;
