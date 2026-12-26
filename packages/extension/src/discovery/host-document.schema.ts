import { z } from 'zod';
import {
  ColorSchema,
  CommitSchema,
  ExtensionIdSchema,
  IconNameSchema,
  PackageNameSchema,
  VersionSchema,
} from '../manifest/primitives.schema.js';
import { AGENTS_RULE, AgentRowSchema, agentsAreOwn } from '../agents/agent-row.schema.js';
import {
  DescriptionSchema,
  ServedToolSchema,
  TOOLS_RULE,
  toolsAreOwn,
} from './discovery.schema.js';
import { APP_ROW_RULE, appRowFits, AppRowSchema, SERVES_KINDS } from './served.schema.js';

export const HOST_KINDS = ['local', 'cloud'] as const;

// down: the installation lists it and no container answered with a valid document.
export const ENTRY_STATES = ['running', 'starting', 'failed', 'disabled', 'down'] as const;

const ServedExposeSchema = z.enum(['public', 'internal']);

// A part not named is off; app and pages are for the internet or not at all.
export const ExposeSchema = z.strictObject({
  mcp: ServedExposeSchema.optional().describe('`public`: the router serves `/mcp/<id>`.'),
  api: ServedExposeSchema.optional().describe('`public`: the router serves `/api/<id>/*`.'),
  app: z
    .literal('public')
    .optional()
    .describe('The app is in the shell, and its files are at `/app/<id>/*`.'),
  pages: z
    .literal('public')
    .optional()
    .describe('The pages part answers at `/`. One row of a host at most.'),
});

export const ExtensionEntrySchema = z
  .strictObject({
    id: ExtensionIdSchema,
    version: VersionSchema,
    commit: CommitSchema.optional(),
    description: DescriptionSchema.optional(),
    parts: z.array(z.enum(SERVES_KINDS)),
    tools: z.array(ServedToolSchema).min(1).optional(),
    openapi: z
      .string()
      .regex(/^\/api\/[a-z][a-z0-9-]*\/openapi\.json$/)
      .optional(),
    icon: IconNameSchema.optional(),
    color: ColorSchema.optional(),
    app: AppRowSchema.optional(),
    agents: z
      .array(AgentRowSchema)
      .min(1)
      .optional()
      .describe(
        'The agents of the extension. A cloud host lists them when the extension serves them; one with `cloud: false` does not run there.'
      ),
    expose: ExposeSchema,
    state: z.enum(ENTRY_STATES),
  })
  .refine(({ id, parts, app }) => appRowFits({ id, serves: parts, app }), APP_ROW_RULE)
  .refine(({ id, openapi }) => !openapi || openapi === `/api/${id}/openapi.json`, {
    message: 'openapi is /api/{id}/openapi.json',
    path: ['openapi'],
  })
  .refine(toolsAreOwn, TOOLS_RULE)
  .refine(agentsAreOwn, AGENTS_RULE);

// The shell is a library the host serves: named here only, never a row of extensions.
const ShellSchema = z.strictObject({ package: PackageNameSchema, version: VersionSchema });

// The app host program that serves this document (a cloud host); the daemon leaves it out.
export const ProgramSchema = z.strictObject({ version: VersionSchema, commit: CommitSchema });

// The primary extension owns the host root: the shell shows its app at / and /<page>, and its api
// part answers the files at /. The row must exist, its app part must be public (the page shows
// it) and it must not be disabled; down, failed and starting may come back.
export const PRIMARY_RULE = {
  message: 'names a row of this host that is not disabled and whose app part is public',
  path: ['primary'],
};

const primaryFits = ({
  primary,
  extensions,
}: {
  primary?: string;
  extensions: { id: string; expose: { app?: unknown }; state: string }[];
}): boolean =>
  primary === undefined ||
  extensions.some((e) => e.id === primary && e.expose.app === 'public' && e.state !== 'disabled');

const uniqueIds = ({ extensions }: { extensions: { id: string }[] }) =>
  new Set(extensions.map((e) => e.id)).size === extensions.length;

// GET /.well-known/agentage-host.json: one app host, built from the documents of its extensions.
export const HostDocumentSchema = z
  .strictObject({
    host: z
      .string()
      .max(63)
      .regex(/^[a-z][a-z0-9-]*$/),
    kind: z.enum(HOST_KINDS),
    program: ProgramSchema.optional(),
    shell: ShellSchema.optional(),
    primary: ExtensionIdSchema.optional(),
    extensions: z.array(ExtensionEntrySchema),
  })
  .refine(uniqueIds, { message: 'one entry for each id', path: ['extensions'] })
  .refine(primaryFits, PRIMARY_RULE);

export type HostDocument = z.infer<typeof HostDocumentSchema>;
export type HostEntry = HostDocument['extensions'][number];
export type HostKind = (typeof HOST_KINDS)[number];
export type Expose = z.infer<typeof ExposeSchema>;
export type Program = z.infer<typeof ProgramSchema>;
