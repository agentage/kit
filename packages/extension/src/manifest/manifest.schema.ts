import { z } from 'zod';
import {
  camelName,
  CommandNameSchema,
  ColorSchema,
  ExtensionIdSchema,
  FIRST_PARTY_IDS,
  SHELL_API_IDS,
  IconNameSchema,
  PackageNameSchema,
  PackagePathSchema,
  SecretNameSchema,
  SemverRangeSchema,
  SettingKeySchema,
  StoreKindSchema,
  VersionSchema,
} from './primitives.schema.js';
import { isSharedKey } from './qualified-key.js';
import {
  ArgTypeSchema,
  DatabasesSchema,
  SecretSchema,
  SettingSchema,
  usesRules,
  UsesSchema,
} from './share.schema.js';
import { WorkerPartSchema } from './worker-ask.schema.js';

const CodePartSchema = z.union([
  z.boolean(),
  z.strictObject({
    entry: PackagePathSchema.optional().describe('Entry file, when not `./dist/<part>/index.js`.'),
  }),
]);

const StorePartSchema = z.union(
  [StoreKindSchema, z.strictObject({ kind: StoreKindSchema.describe('The store kind.') })],
  { error: `one of ${StoreKindSchema.options.join(', ')}` }
);

const ROUTED = ['pages', 'ui', 'app', 'api', 'mcp'] as const;

const PartsSchema = z
  .strictObject({
    pages: CodePartSchema.optional().describe('Static pages: a map of path to text or bytes.'),
    ui: CodePartSchema.optional().describe('Widgets: custom elements on `@agentage/widget`.'),
    app: z.boolean().optional().describe('A React page in the app shell. Needs `agentage.app`.'),
    api: CodePartSchema.optional().describe('HTTP routes under `/api/<id>/`.'),
    mcp: CodePartSchema.optional().describe('MCP tools, served as `<id>_<name>`.'),
    worker: z
      .union([z.boolean(), WorkerPartSchema])
      .optional()
      .describe('Jobs on a five-field cron.'),
    cli: CodePartSchema.optional().describe('Terminal commands. Needs `agentage.commands`.'),
    store: StorePartSchema.optional().describe('The store that `ctx.store` opens.'),
    agents: z.boolean().optional().describe('Agents: the files `src/agents/<name>.agent.md`.'),
  })
  .refine((parts) => ROUTED.some((kind) => isOn(parts[kind])), {
    message: 'at least one routed part (pages, ui, app, api or mcp)',
  });

const CommandSchema = z.strictObject({
  name: CommandNameSchema.describe(
    'The command: a lowercase letter, then lowercase letters, digits or `-`. Unique.'
  ),
  summary: z.string().min(1).max(120).describe('One line for the help text.'),
  args: z
    .array(
      z.strictObject({
        name: CommandNameSchema.describe(
          'The argument: `ctx.args.<name>` and the option `--<name>`.'
        ),
        type: ArgTypeSchema.describe('The value is parsed to this type. A boolean is a flag only.'),
        required: z.boolean().optional().meta({
          description: '`false` allows a missing value. An absent boolean is always `false`.',
          default: true,
        }),
        description: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Text for the help of the command.'),
      })
    )
    .optional()
    .describe('The arguments, in the order of their positions.'),
});

// An item under the app row in the shell's Apps list: a page of the app, relative to `/{id}/`.
const AppPathSchema = z
  .string()
  .max(200)
  .regex(/^(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*)?$/)
  .refine((p) => !p.split('/').some((s) => s === '.' || s === '..'), 'no . or .. segment');

const PAGE_SEGMENT = /^[A-Za-z0-9._~-]+$/;

// A page with no nav row: a path under the app, written with a leading /; a final /* allows every path below it.
export const AppPagePathSchema = z
  .string()
  .max(200)
  .superRefine((path, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (!path.startsWith('/')) return bad('a page path starts with /, for example /theming');
    const star = path.indexOf('*');
    if (star !== -1 && !(path.endsWith('/*') && star === path.length - 1))
      return bad('* is allowed only at the end, written /*, for example /components/*');
    const body = star === -1 ? path : path.slice(0, -2);
    if (body === '' || (star === -1 && path === '/')) return;
    const segments = body.slice(1).split('/');
    if (segments.some((seg) => seg === '.' || seg === '..'))
      return bad('a page path has no . or .. segment');
    if (!segments.every((seg) => PAGE_SEGMENT.test(seg)))
      return bad('a page path has segments of A-Z a-z 0-9 . _ ~ -, with no empty segment or end /');
  });

export const AppNavItemSchema = z.strictObject({
  title: z.string().min(1).max(40).describe('The text of the entry.'),
  path: AppPathSchema.describe(
    'The page, relative to `/<id>/`: segments of `A-Z a-z 0-9 . _ ~ -`, never `.` or `..`.'
  ),
  icon: IconNameSchema.optional().describe('A lucide icon name.'),
});

// A group of the docs shell navigation: a title row with its pages one level in (one level of groups).
export const AppNavGroupSchema = z.strictObject({
  title: z.string().min(1).max(40).describe('The text of the group.'),
  items: z
    .array(AppNavItemSchema)
    .min(1)
    .max(100)
    .describe(
      'The pages of the group, one level in: a group holds no group, no `path` and no `icon`.'
    ),
});

export type AppNavItem = z.infer<typeof AppNavItemSchema>;
export type AppNavEntry = AppNavItem | z.infer<typeof AppNavGroupSchema>;

// The app's own settings page, relative to `/{id}/`: an entry in the shell's settings dialog.
export const AppSettingsSchema = z.strictObject({
  title: z.string().min(1).max(40).optional().describe('The entry text, else the app title.'),
  path: AppPathSchema.describe('The page, relative to `/<id>/`, with the rules of a nav path.'),
});

// The nav row of the app part; icon is a lucide icon name; nav lists items under the row.
export const AppMetaSchema = z.strictObject({
  title: z.string().min(1).max(40).describe('The text of the nav row.'),
  icon: IconNameSchema.optional().describe('A lucide icon name, else `agentage.icon`.'),
  order: z.int().min(0).max(10000).optional().meta({
    description: 'Sorts the nav rows, then the title does. A high value puts the row last.',
    default: 1000,
  }),
  nav: z
    .array(z.union([AppNavItemSchema, AppNavGroupSchema]))
    .max(40)
    .optional()
    .describe('Entries under the nav row, shown before the app opens: items, or groups of items.'),
  pages: z
    .array(AppPagePathSchema)
    .max(200)
    .optional()
    .describe(
      'Pages with no nav row: `/theming`, or `/components/*` for all below. An entry starts with `/`. Its segments use `A-Z a-z 0-9 . _ ~ -`, never `.` or `..`. A `*` is only the last segment. With the key, any path outside the root, `nav` and this list is a 404.'
    ),
  pinned: z.boolean().optional().meta({
    description: 'Lists the row in the first group of the left panel, above Apps.',
    default: false,
  }),
  settings: AppSettingsSchema.optional().describe(
    "The app's own settings page: an entry under Extensions in the settings dialog."
  ),
  shell: z
    .array(z.literal('extensions'))
    .max(1)
    .optional()
    .describe(
      "Gives the app the user's extension switches. Only for the id `marketplace` in an `@agentage/` package."
    ),
});

// Agents are files, not code, so no grant names them.
const PART_NAMES = Object.keys(PartsSchema.shape).filter((name) => name !== 'agents');

// The grant a part with no user request asks for: scopes on the own extension, and the parts that get it.
export const SystemGrantSchema = z.strictObject({
  scopes: z
    .array(z.string())
    .min(1, { error: 'at least one scope' })
    .describe('`<id>:read` or `<id>:write` of the own id. Never `admin`, no repeat.'),
  parts: z
    .array(z.enum(PART_NAMES))
    .min(1)
    .default(['worker'])
    .describe('The parts that get the grant. Only `worker` is accepted today.'),
});

const SystemSchema = z.union([z.boolean(), SystemGrantSchema]).meta({
  description:
    'Work with no caller. `true`: global data only. The object asks for a grant, so a worker can call `ctx.runAs`.',
  default: false,
});

// Tables of the store that name a user but hold host data (an audit row, a log), each with the reason.
const HostDataSchema = z
  .record(z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/), z.string().min(10).max(200))
  .describe(
    'Store tables that name a user but hold host data, each with the reason. The rule `data-store-user` then does not warn.'
  );

// Each preset is a reviewed list of sources in the kit: a manifest never names a host.
const AnalyticsSchema = z
  .enum(['ga4'])
  .describe(
    'Opens the security policy of the pages and api parts for one analytics provider: `ga4` is Google Analytics 4. Without the key, the policy allows none.'
  );

const AgentageBaseSchema = z.strictObject({
  id: ExtensionIdSchema.describe(
    'The extension id: a lowercase letter, then lowercase letters, digits or `-`. Never a reserved name.'
  ),
  parts: PartsSchema.describe('The parts. At least one of `pages`, `ui`, `app`, `api`, `mcp`.'),
  icon: IconNameSchema.optional().describe('A lucide icon name for the extension.'),
  color: ColorSchema.optional().describe('The color of the extension icon.'),
  app: AppMetaSchema.optional().describe('The nav row of the app part. Comes with `parts.app`.'),
  commands: z
    .array(CommandSchema)
    .min(1)
    .optional()
    .describe('The terminal commands. Comes with `parts.cli`.'),
  settings: z
    .record(SettingKeySchema, SettingSchema)
    .optional()
    .describe('Config values by key, such as `echo.prefix`. `shared.<key>` is one value for all.'),
  secrets: z
    .array(SecretSchema)
    .optional()
    .describe('Names, never values. A plain name is mounted in every part but `ui`.'),
  databases: DatabasesSchema.optional().describe(
    'Own databases by name (lowercase letters, digits, `-`), opened with `ctx.db(name)`.'
  ),
  uses: UsesSchema.optional().describe('What the extension reads from other extensions.'),
  system: SystemSchema.optional(),
  hostData: HostDataSchema.optional(),
  analytics: AnalyticsSchema.optional(),
});

const AgentageSchema = AgentageBaseSchema.superRefine(crossFieldRules);

export const PackageSchema = z
  .looseObject({
    name: PackageNameSchema.describe('The npm name. A first-party id needs `@agentage/`.'),
    version: VersionSchema.describe('An exact semver version.'),
    engines: z
      .looseObject({
        agentage: SemverRangeSchema.describe('The range of kit versions the extension runs on.'),
      })
      .describe('The npm `engines` block.'),
    agentage: AgentageSchema.describe('The extension manifest.'),
    // Outside `agentage`, which is strict: an older kit ignores this key and requires the value.
    agentageOptionalSecrets: z
      .array(SecretNameSchema)
      .optional()
      .describe('Names in `agentage.secrets` that a host may leave with no value.'),
  })
  .refine(optionalSecretsDeclared, {
    message: 'every optional secret is a secret in agentage.secrets, not a shared one',
    path: ['agentageOptionalSecrets'],
  })
  .refine((pkg) => !isFirstParty(pkg.agentage.id) || pkg.name.startsWith('@agentage/'), {
    message: 'a first-party id is claimed only by an @agentage/ package',
    path: ['name'],
  })
  .refine((pkg) => !pkg.agentage.app?.shell?.length || mayUseShellApis(pkg), {
    message: `app.shell is only for ${SHELL_API_IDS.join(', ')} in an @agentage/ package`,
    path: ['agentage', 'app', 'shell'],
  });

export type CodePart = z.infer<typeof CodePartSchema>;
export type CommandSpec = z.infer<typeof CommandSchema>;
export type Parts = z.infer<typeof PartsSchema>;
export type ExtensionPackage = z.infer<typeof PackageSchema>;

function optionalSecretsDeclared(pkg: {
  agentage: z.infer<typeof AgentageBaseSchema>;
  agentageOptionalSecrets?: string[] | undefined;
}): boolean {
  const names = (pkg.agentage.secrets ?? []).map((s) => (typeof s === 'string' ? s : s.name));
  return (pkg.agentageOptionalSecrets ?? []).every((n) => !isSharedKey(n) && names.includes(n));
}

function isOn(part: unknown): boolean {
  return part !== undefined && part !== false;
}

function mayUseShellApis(pkg: { name: string; agentage: { id: string } }): boolean {
  const known = (SHELL_API_IDS as readonly string[]).includes(pkg.agentage.id);
  return known && pkg.name.startsWith('@agentage/');
}

function isFirstParty(id: string): boolean {
  return (FIRST_PARTY_IDS as readonly string[]).includes(id);
}

type Issue = (message: string, path: PropertyKey[]) => void;

function crossFieldRules(manifest: z.infer<typeof AgentageBaseSchema>, ctx: z.RefinementCtx): void {
  const issue: Issue = (message, path) => ctx.addIssue({ code: 'custom', message, path });
  const hasCli = isOn(manifest.parts.cli);
  if (manifest.commands && !hasCli) issue('commands need the cli part', ['commands']);
  if (hasCli && !manifest.commands) issue('the cli part needs commands', ['parts', 'cli']);
  const names = (manifest.commands ?? []).map((command) => command.name);
  if (new Set(names).size !== names.length) issue('command names must be unique', ['commands']);
  secretRules(manifest, issue);
  if (isOn(manifest.parts.app) !== Boolean(manifest.app))
    issue('the app part and agentage.app come together', manifest.app ? ['app'] : ['parts', 'app']);
  if (manifest.settings?.['mcp.listing'] && !isOn(manifest.parts.mcp)) {
    issue('mcp.listing needs the mcp part', ['settings', 'mcp.listing']);
  }
  if (manifest.analytics && !isOn(manifest.parts.pages) && !isOn(manifest.parts.api))
    issue('analytics needs the pages or api part', ['analytics']);
  if (manifest.settings?.shared) issue('a shared setting is shared.<key>', ['settings', 'shared']);
  usesRules(manifest.id, manifest.uses, issue);
  if (typeof manifest.system === 'object')
    systemRules(manifest.id, manifest.parts, manifest.system, issue);
}

const SCOPE = /^([a-z][a-z0-9-]*):([a-z]+)$/;

function systemRules(
  id: string,
  parts: z.infer<typeof PartsSchema>,
  grant: z.infer<typeof SystemGrantSchema>,
  issue: Issue
): void {
  const at = ['system', 'scopes'];
  grant.scopes.forEach((scope, i) => {
    const match = SCOPE.exec(scope);
    const bad = (message: string) => issue(`system scope ${scope}: ${message}`, [...at, i]);
    if (!match) return bad(`write it <extension id>:read or <extension id>:write`);
    if (match[2] === 'admin') return bad('the admin scope is never granted to a part');
    if (match[2] !== 'read' && match[2] !== 'write') return bad('the level is read or write');
    if (match[1] !== id)
      bad(`in this version a scope names the own extension (${id}), not ${match[1]}`);
  });
  if (new Set(grant.scopes).size !== grant.scopes.length) issue('system scopes must be unique', at);
  const names = grant.parts;
  if (new Set(names).size !== names.length)
    issue('system parts must be unique', ['system', 'parts']);
  for (const name of names) {
    const bad = (message: string) => issue(`system part ${name}: ${message}`, ['system', 'parts']);
    if (name === 'api' || name === 'mcp')
      bad(
        'the grant is for a part with no user request; api and mcp answer a user, so they are refused in this version'
      );
    else if (name !== 'worker') bad('in this version only the worker part gets a grant');
    else if (!isOn(parts[name])) bad('the manifest has no such part');
  }
}

function secretRules(manifest: z.infer<typeof AgentageBaseSchema>, issue: Issue): void {
  const names = (manifest.secrets ?? []).map((s) => (typeof s === 'string' ? s : s.name));
  for (const s of manifest.secrets ?? [])
    if (typeof s === 'object' && s.parts?.some((part) => !isOn(manifest.parts[part])))
      issue(`secret ${s.name} names a part the extension does not have`, ['secrets']);
  const ids = names.map(camelName);
  if (new Set(ids).size !== ids.length) issue('secret names must be unique', ['secrets']);
  if (names.includes('shared')) issue('a shared secret is shared.<name>', ['secrets']);
}
