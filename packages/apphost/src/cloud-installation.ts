import { z } from 'zod';
import {
  EXTENSION_ID_MAX,
  ExposeSchema,
  PackageNameSchema,
  VersionSchema,
} from '@agentage/extension/internal';

// C2, the cloud form of installation.json: the one schema of the start and of --check.
const NAME = /^[a-z][a-z0-9-]*$/;
const HostNameSchema = z.string().max(63).regex(NAME);
const IdSchema = z.string().max(EXTENSION_ID_MAX).regex(NAME);
// The auth role of an admin: the one of `access.role`, and the one that gets `shell.hosts`.
export const ADMIN_ROLE = 'admin';
// The sign-in providers of auth that a shell may name.
const PROVIDERS = ['github', 'google', 'microsoft'] as const;
export type ProviderId = (typeof PROVIDERS)[number];
const MACHINE_ONLY = 'is for a machine only, not a cloud app host';

// The JSON schema of a pipe shows its input only, so the pattern of the version is given by hand.
const VERSION_PATTERN = z.toJSONSchema(VersionSchema).pattern;

const required = (message: string) => (i: { input: unknown }) =>
  i.input === undefined ? message : undefined;
const machineOnly = z.never({ error: MACHINE_ONLY }).optional();

const RowSchema = z.strictObject({
  id: IdSchema.describe('The extension id. Each id is listed once.'),
  version: z
    .string({ error: required('is required in a cloud app host') })
    .pipe(VersionSchema)
    .meta({ description: 'The exact release that runs.', pattern: VERSION_PATTERN }),
  source: machineOnly,
  enabled: machineOnly,
  store: z
    .enum(['postgres', 'git', 'clickhouse', 'sqlite'])
    .optional()
    .describe('The store that the deploy gives the extension.'),
  track: z
    .literal('latest')
    .optional()
    .describe(
      'For the release tooling: move `version` to each new release. The program ignores it.'
    ),
  settings: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Values for `agentage.settings` of the manifest. The deploy hands them to the part.'),
  expose: ExposeSchema.optional().describe(
    'The parts that the router serves. A part not named is off.'
  ),
  serviceIngest: z
    .array(z.string().regex(/^\/[a-z0-9/_-]*$/))
    .max(4)
    .optional()
    .describe('Api paths below `/api/<id>` that take a service token as sent, with no exchange.'),
  admin: z
    .literal(true)
    .optional()
    .describe('A cookie session gets the plain admin token for this row. Needs `access.role`.'),
});

// {core} or {<host>}, never an address: a token of a user goes there. No xn--: Node versions parse it differently.
const REMOTE_ORIGIN = /^\{(?!xn--)[a-z][a-z0-9-]{0,62}\}$/;

// An api answered by another host: /api/{id}/* is forwarded there (cloud-remote.ts).
const RemoteSchema = z.strictObject({
  id: IdSchema.describe('The id. It is no row of this host.'),
  origin: z
    .string()
    .regex(REMOTE_ORIGIN, { error: 'is {core} or {<host>}, never an address' })
    .describe(
      '`{core}`: the host of `AGENTAGE_CORE_URL`. `{<host>}`: another host of the same site.'
    ),
});

// No dot, percent sign, query or last slash: the shell adds `?limit=` and `/<id>` to it as text.
export const PREFERENCES_PATH = /^\/api\/([a-z][a-z0-9-]*)(\/[a-z0-9_-]+)+$/;

const ShellSchema = z.strictObject({
  package: PackageNameSchema.describe('A shell package that the program carries.'),
  version: z.never({ error: 'is gone: the program carries the shell version' }).optional(),
  title: z.string().max(64).optional().describe('Reserved: the program accepts and ignores it.'),
  home: z
    .string()
    .regex(/^\//)
    .optional()
    .describe('Reserved: the program accepts and ignores it.'),
  preferences: z
    .string()
    .max(128)
    .regex(PREFERENCES_PATH, { error: 'is a path of this host, /api/<id>/<name>' })
    .optional()
    .describe('The path on this host where the shell reads and writes the user preferences.'),
  hosts: z
    .array(HostNameSchema)
    .min(2)
    .max(8)
    .refine((hosts) => new Set(hosts).size === hosts.length, { error: 'lists a host twice' })
    .optional()
    .describe('The hosts that an admin switches between in the shell, this host included.'),
  providers: z
    .array(z.enum(PROVIDERS))
    .min(1)
    .max(PROVIDERS.length)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'lists a provider twice' })
    .optional()
    .describe('The sign-in providers that the signed-out page links to, in this order.'),
});

const ProgramSchema = z.strictObject(
  {
    version: VersionSchema.describe(
      'The version of the running program, else the start is refused.'
    ),
  },
  { error: required('is required: { "version": "x.y.z" }') }
);

// Opt-in: only an account with this auth role gets the host; any other signed-in account goes to `else`.
const AccessSchema = z.strictObject({
  role: z.literal(ADMIN_ROLE).describe('The auth role that gets the host.'),
  else: z
    .url({ protocol: /^https$/, error: 'is an absolute https URL' })
    .meta({ description: 'The https page for any other signed-in user.', pattern: '^https://' }),
});

const ImportSchema = z.strictObject({
  from: z.string().regex(NAME).describe('The host that serves the widgets.'),
  id: z.string().regex(NAME).describe('The extension on that host.'),
  widgets: z.array(z.string().regex(NAME)).describe('The names of the widgets.'),
});

const GatewaySchema = z.strictObject({
  enabled: z.boolean().describe('`true`: the host serves `/mcp`. `false`: as with no key.'),
  sources: z
    .array(IdSchema)
    .min(1)
    .max(16)
    .describe('The ids whose tools `/mcp` lists. Each one is a row or a remote.'),
  view: IdSchema.optional().describe(
    'The row whose api answers which sources and tools a caller sees.'
  ),
});

const AliasSchema = z.strictObject({
  origin: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+$/)
    .describe('The https origin of the other address.'),
  path: z
    .string()
    .regex(/^(\/[a-z0-9_-]+)+$/)
    .describe('The path that clients call on that origin.'),
  to: z
    .string()
    .regex(/^\/mcp\/[a-z][a-z0-9-]*$/)
    .describe('The path on this host that the edge sends it to: `/mcp/<id>` of a row.'),
});

export const CloudInstallationSchema = z.strictObject({
  host: HostNameSchema.describe('The name of the host, equal to its folder.'),
  core: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+$/)
    .optional()
    .describe('Reserved: the program reads the core from `AGENTAGE_CORE_URL`.'),
  program: ProgramSchema.describe('The app host program.'),
  shell: ShellSchema.optional().describe('The shell at `/`. Without it the host has no shell.'),
  primary: IdSchema.optional().describe(
    'The row whose app is at `/` and whose api part answers the files at `/`. Needs `shell`.'
  ),
  extensions: z.array(RowSchema).describe('The extensions of the host, one row each.'),
  remotes: z
    .array(RemoteSchema)
    .max(8)
    .optional()
    .describe(
      'Ids whose `/api/<id>/*` another host answers. Their tools can be sources of `gateway`.'
    ),
  accepts: z
    .array(IdSchema)
    .max(16)
    .optional()
    .describe('Rows whose api and mcp take an exchange token that another host forwards.'),
  imports: z
    .array(ImportSchema)
    .optional()
    .describe('Reserved, for widgets of other hosts: the program accepts and ignores it.'),
  gateway: GatewaySchema.optional().describe('One MCP endpoint `/mcp` for the tools of many ids.'),
  aliases: z
    .array(AliasSchema)
    .max(8)
    .optional()
    .describe('Other public addresses of an MCP part, each one a complete OAuth resource.'),
  access: AccessSchema.optional().describe('Keeps the host for one auth role.'),
});

export type CloudInstallation = z.infer<typeof CloudInstallationSchema>;
export type CloudAccess = NonNullable<CloudInstallation['access']>;
export type CloudRow = CloudInstallation['extensions'][number];
// The keys the discovery and the runs read.
export type CloudRows = Pick<CloudInstallation, 'host' | 'primary' | 'extensions'>;
