import { z } from 'zod';
import { ExposeSchema, PackageNameSchema, VersionSchema } from '@agentage/extension/internal';

// C2, the cloud form of installation.json: the one schema of the start and of --check.
const NAME = /^[a-z][a-z0-9-]*$/;
const MACHINE_ONLY = 'is for a machine only, not a cloud app host';

const required = (message: string) => (i: { input: unknown }) =>
  i.input === undefined ? message : undefined;
const machineOnly = z.never({ error: MACHINE_ONLY }).optional();

const RowSchema = z.strictObject({
  id: z.string().max(48).regex(NAME),
  version: z.string({ error: required('is required in a cloud app host') }).pipe(VersionSchema),
  source: machineOnly,
  enabled: machineOnly,
  store: z.enum(['postgres', 'git', 'clickhouse', 'sqlite']).optional(),
  track: z.literal('latest').optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  expose: ExposeSchema.optional(),
  // Api paths below /api/{id} that take a service token as sent when the exchange is on.
  serviceIngest: z
    .array(z.string().regex(/^\/[a-z0-9/_-]*$/))
    .max(4)
    .optional(),
  // A cookie session gets auth's plain admin token for this row; only on a host of access.role admin.
  admin: z.literal(true).optional(),
});

// An api answered by core: /api/{id}/* is forwarded to AGENTAGE_CORE_URL (cloud-remote.ts).
const RemoteSchema = z.strictObject({
  id: z.string().max(48).regex(NAME),
  origin: z.literal('{core}', { error: 'is {core}, the only remote origin' }),
});

const ShellSchema = z.strictObject({
  package: PackageNameSchema,
  version: z.never({ error: 'is gone: the program carries the shell version' }).optional(),
  title: z.string().max(64).optional(),
  home: z.string().regex(/^\//).optional(),
});

const ProgramSchema = z.strictObject(
  { version: VersionSchema },
  { error: required('is required: { "version": "x.y.z" }') }
);

// Opt-in: only an account with this auth role gets the host; any other signed-in account goes to `else`.
const AccessSchema = z.strictObject({
  role: z.literal('admin'),
  else: z.url({ protocol: /^https$/, error: 'is an absolute https URL' }),
});

const ImportSchema = z.strictObject({
  from: z.string().regex(NAME),
  id: z.string().regex(NAME),
  widgets: z.array(z.string().regex(NAME)),
});

export const CloudInstallationSchema = z.strictObject({
  host: z.string().max(63).regex(NAME),
  core: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+$/)
    .optional(),
  program: ProgramSchema,
  shell: ShellSchema.optional(),
  // The primary extension: the shell shows its app at / and /<page>, and its api part answers
  // the files at /. A host with no primary routes as before.
  primary: z.string().max(48).regex(NAME).optional(),
  extensions: z.array(RowSchema),
  remotes: z.array(RemoteSchema).max(8).optional(),
  // Rows whose /api takes an exchange token of their id as sent (a remote row of another host).
  accepts: z.array(z.string().max(48).regex(NAME)).max(16).optional(),
  imports: z.array(ImportSchema).optional(),
  access: AccessSchema.optional(),
});

export type CloudInstallation = z.infer<typeof CloudInstallationSchema>;
export type CloudAccess = NonNullable<CloudInstallation['access']>;
export type CloudRow = CloudInstallation['extensions'][number];
// The keys the discovery and the runs read.
export type CloudRows = Pick<CloudInstallation, 'host' | 'primary' | 'extensions'>;
