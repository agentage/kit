import { z } from 'zod';
import { buildInfoFromEnv } from '@agentage/extension/internal';

export type Env = Readonly<Record<string, string | undefined>>;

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
  VERSION: z
    .string()
    .regex(/^\d+\.\d+\.\d+/)
    .default('0.0.0'),
});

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
  return { port, version, dataFile, dataDir, keysDir, migrateKeysDir, build, issuer, audience };
};

export type DataConfig = ReturnType<typeof configFromEnv>;
