import { mkdirSync, writeFileSync } from 'node:fs';
import { installationSchemaText } from '../packages/apphost/dist/installation-schema.js';

const dir = new URL('../packages/apphost/schemas/', import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('installation.schema.json', dir), installationSchemaText());
