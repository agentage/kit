import { jsonSchemaOf, schemaText } from '@agentage/extension/internal';
import { CloudInstallationSchema } from './cloud-installation.js';

// Generated from the Zod schema, the source of truth; the rules across keys live in cloud-rules.ts.
export const installationSchemaText = (): string =>
  schemaText(
    jsonSchemaOf('installation.schema.json', {
      schema: CloudInstallationSchema,
      title: 'installation.json of a cloud app host',
    })
  );
