import { z } from 'zod';
import {
  DatabaseNameSchema,
  ExtensionIdSchema,
  ManifestSecretNameSchema,
  SecretPartSchema,
} from './primitives.schema.js';
import { SHARED_OWNER } from './qualified-key.js';

export const ArgTypeSchema = z.enum(['string', 'integer', 'number', 'boolean']);

const ReadShareSchema = z.literal('read');

export const SettingSchema = z
  .strictObject({
    type: ArgTypeSchema.describe('The type of the value.'),
    default: z
      .union([z.string(), z.number(), z.boolean()])
      .describe('The value when the host sets none. It fits `type` and `enum`.'),
    enum: z.array(z.string()).min(1).optional().describe('The only values allowed.'),
    description: z.string().min(1).max(200).optional().describe('What the setting does.'),
    share: ReadShareSchema.optional().describe('Other extensions may read the value (`uses`).'),
  })
  .refine((setting) => defaultFits(setting.type, setting.default), {
    message: 'default does not match type',
  })
  .refine((setting) => !setting.enum || setting.enum.includes(String(setting.default)), {
    message: 'default is not one of enum',
  });

// A plain name, or an object with no parts, goes to every part but ui; else to the parts named.
export const SecretSchema = z.union([
  ManifestSecretNameSchema,
  z.strictObject({
    name: ManifestSecretNameSchema.describe(
      'The secret name, such as `api-token`, or `shared.<name>` for one value for all.'
    ),
    parts: z
      .array(SecretPartSchema)
      .min(1)
      .optional()
      .describe('Mounts the secret in these parts only, else in every part but `ui`.'),
    share: ReadShareSchema.optional().describe('Other extensions may read the value (`uses`).'),
  }),
]);

export const DatabaseTypeSchema = z.enum(['sqlite', 'postgres', 'git']);

// One engine for every host, or one for each host kind.
const DatabaseTypesSchema = z.union([
  DatabaseTypeSchema,
  z.strictObject({
    local: DatabaseTypeSchema.describe('The engine on a machine.'),
    cloud: DatabaseTypeSchema.describe('The engine on a cloud host.'),
  }),
]);

const DatabaseShape = z.strictObject({
  share: z
    .enum(['read', 'write'])
    .optional()
    .describe(
      'Other extensions may read, or read and write (`uses`). A global database: `read` only.'
    ),
  type: DatabaseTypesSchema.optional().meta({
    description: 'One engine for every host, or one for each host kind.',
    default: 'sqlite',
  }),
  global: z.boolean().optional().meta({
    description: 'One database for all users. `false`: the data belongs to users.',
    default: false,
  }),
  force: z.boolean().optional().meta({
    description:
      'A cloud `git` database only: a push may replace `refs/heads/main` of its own repo, never of a named repo.',
    default: false,
  }),
});

// The engine the entry names for the cloud host: the rule of databaseTypeOf, which reads this file.
const cloudType = (entry: z.infer<typeof DatabaseShape>): DatabaseType =>
  typeof entry.type === 'object' ? entry.type.cloud : (entry.type ?? 'sqlite');
const FORCE_RULE = { message: 'force is for a git database of the cloud only', path: ['force'] };

export const DatabaseSchema = DatabaseShape.refine(
  (entry) => entry.force !== true || cloudType(entry) === 'git',
  FORCE_RULE
);

export const DatabasesSchema = z.record(DatabaseNameSchema, DatabaseSchema);

export type DatabaseType = z.infer<typeof DatabaseTypeSchema>;
export type DatabaseDeclaration = z.infer<typeof DatabaseSchema>;

const OWNER = '[a-z][a-z0-9-]*';
const SETTING_PATH = '[a-z][A-Za-z0-9]*(?:\\.[a-z][A-Za-z0-9]*)*';

const QualifiedSettingSchema = z
  .string()
  .max(97)
  .regex(new RegExp(`^${OWNER}\\.${SETTING_PATH}$`), { message: '<owner>.<setting key>' });

const QualifiedSecretSchema = z
  .string()
  .max(81)
  .regex(new RegExp(`^${OWNER}\\.[a-z][a-z0-9-]*$`), { message: '<owner>.<secret name>' });

const DatabaseUseSchema = z
  .string()
  .max(71)
  .regex(new RegExp(`^${OWNER}\\.[a-z][a-z0-9-]*(?::write)?$`), {
    message: '<owner>.<database>, optional :write',
  });

export const UsesSchema = z.strictObject({
  settings: z.array(QualifiedSettingSchema).optional().describe('`<owner>.<setting key>`.'),
  secrets: z.array(QualifiedSecretSchema).optional().describe('`<owner>.<secret name>`.'),
  databases: z
    .array(DatabaseUseSchema)
    .optional()
    .describe('`<owner>.<database>`, with `:write` at the end to change data.'),
});

export type ArgType = z.infer<typeof ArgTypeSchema>;
export type SecretSpec = z.infer<typeof SecretSchema>;
export type SettingSpec = z.infer<typeof SettingSchema>;
export type Uses = z.infer<typeof UsesSchema>;

export function defaultFits(type: ArgType, value: unknown): boolean {
  if (type === 'integer') return Number.isSafeInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
}

type Issue = (message: string, path: PropertyKey[]) => void;

const USE_KINDS = ['settings', 'secrets', 'databases'] as const;

// The owner is the text before the first dot; a malformed entry has its own issue already.
const ownerOf = (entry: string): string | undefined =>
  entry.includes('.') ? entry.slice(0, entry.indexOf('.')) : undefined;

const ownerProblem = (owner: string, id: string): string | undefined => {
  if (owner === SHARED_OWNER) return 'a shared key is declared in settings or secrets, not in uses';
  if (owner === id) return 'names the extension itself: use the bare key';
  if (!ExtensionIdSchema.safeParse(owner).success) return `${owner} is not an extension id`;
  return undefined;
};

// Each uses entry names another extension once; a shared key is never used, it is declared.
export function usesRules(id: string, uses: Uses | undefined, issue: Issue): void {
  for (const kind of USE_KINDS) {
    const seen = new Set<string>();
    const entries: unknown = uses?.[kind];
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry: string, at) => {
      const owner = ownerOf(entry);
      const problem = owner === undefined ? undefined : ownerProblem(owner, id);
      if (problem) issue(problem, ['uses', kind, at]);
      const key = entry.replace(/:write$/, '');
      if (seen.has(key)) issue(`${key} is listed twice`, ['uses', kind, at]);
      seen.add(key);
    });
  }
}
