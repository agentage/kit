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
  AGENTAGE_ISSUER: z
    .url({ protocol: /^https$/ })
    .refine((v) => new URL(v).origin === v, 'an https origin with no path or trailing slash'),
  AGENTAGE_AUDIENCE: z.string().min(1),
  // A SQLite process is 72 MB at rest, 104 MB with a 15 MiB reply, 149 MB at the worst accepted row (heap 64).
  AGENTAGE_DATA_SQLITE_PROCESSES: count(256).default(4),
  // The resident limit of a process; by default processes times limit fit the 1 GiB service.
  AGENTAGE_DATA_SQLITE_RSS_MB: count(4096).optional(),
  // Only a test on a platform with no /proc sets it: the memory watch cannot run there.
  AGENTAGE_DATA_TEST_NO_PROC: z.enum(['1']).optional(),
  AGENTAGE_DATA_SQLITE_HEAP_MB: count(4096).default(64),
  AGENTAGE_DATA_SQLITE_FILE_BYTES: count(2 ** 40).default(2 ** 30),
  VERSION: z
    .string()
    .regex(/^\d+\.\d+\.\d+/)
    .default('0.0.0'),
});

// The service; the worst growth of one call (16 columns of 1 MiB: 77 MB measured, 80 with margin); the least limit.
const [RAM_MB, SERVICE_MB, SPIKE_MB, MIN_RSS_MB] = [1024, 128, 80, 144];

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
  const rssMb =
    read.data.AGENTAGE_DATA_SQLITE_RSS_MB ??
    Math.floor((RAM_MB - SERVICE_MB) / processes) - SPIKE_MB;
  const worst = processes * (rssMb + SPIKE_MB) + SERVICE_MB;
  if (rssMb < MIN_RSS_MB || worst > RAM_MB)
    throw new Error(
      `data service settings refused: ${processes} processes of ${rssMb} MB need ${worst} MB of ${RAM_MB}`
    );
  const sqlite = {
    processes,
    rssMb,
    heapMb: read.data.AGENTAGE_DATA_SQLITE_HEAP_MB,
    fileBytes: read.data.AGENTAGE_DATA_SQLITE_FILE_BYTES,
    noProc: read.data.AGENTAGE_DATA_TEST_NO_PROC === '1',
  };
  const paths = { dataFile, dataDir, keysDir, migrateKeysDir };
  return { port, version, ...paths, build, issuer, audience, sqlite };
};

export type DataConfig = ReturnType<typeof configFromEnv>;
