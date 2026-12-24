import { z } from 'zod';
import { CloudInstallationSchema } from './cloud-installation.js';

const FILE = 'installation.schema.json';

// Generated from the Zod schema, the source of truth; the rules across keys live in cloud-rules.ts.
export const installationSchemaText = (): string => {
  const schema = {
    $id: `https://agentage.io/schemas/${FILE}`,
    title: 'installation.json of a cloud app host',
    ...z.toJSONSchema(CloudInstallationSchema, { io: 'input' }),
  };
  return `${JSON.stringify(schema, null, 2)}\n`;
};
