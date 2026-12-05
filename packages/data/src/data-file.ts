import { z } from 'zod';
import { DatabasesSchema, ExtensionIdSchema, UsesSchema } from '@agentage/extension/internal';
import { issuesOf } from './config.js';

// A service or host name: it also names a key file, so never a path.
const NameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/);

const ServiceSchema = z.strictObject({
  ext: ExtensionIdSchema,
  databases: DatabasesSchema.default({}),
  uses: UsesSchema.default({}),
  system: z.boolean().default(false),
});

const unique = (services: Record<string, { ext: string }>) =>
  new Set(Object.values(services).map((s) => s.ext)).size === Object.keys(services).length;

// data.json: the services of one app host that hold data, rendered by apphosts from the records.
export const DataFileSchema = z.strictObject({
  host: NameSchema,
  services: z
    .record(NameSchema, ServiceSchema)
    .refine(unique, { message: 'one service for each extension' }),
});

export type DataFile = z.infer<typeof DataFileSchema>;

const jsonOf = (text: string, path: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${path} is not JSON`);
  }
};

// The parsed file, or a throw that names the file and each problem: a bad file never starts.
export const parseDataFile = (text: string, path: string): DataFile => {
  const read = DataFileSchema.safeParse(jsonOf(text, path));
  if (!read.success) throw new Error(`${path} refused: ${issuesOf(read.error)}`);
  return read.data;
};
