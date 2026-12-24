import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installationSchemaText } from './installation-schema.js';

const FILE = join(import.meta.dirname, '../schemas/installation.schema.json');

describe('the JSON schema of installation.json', () => {
  it('the committed file equals what the Zod schema generates (npm run schemas)', () => {
    expect(readFileSync(FILE, 'utf8')).toBe(installationSchemaText());
  });
});
