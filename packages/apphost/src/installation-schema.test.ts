import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installationSchemaText } from './installation-schema.js';

const FILE = join(import.meta.dirname, '../schemas/installation.schema.json');

describe('the JSON schema of installation.json', () => {
  it('the committed file equals what the Zod schema generates (npm run schemas)', () => {
    expect(readFileSync(FILE, 'utf8')).toBe(installationSchemaText());
  });

  it('holds the pattern of a row version and of an https page', () => {
    const { properties } = JSON.parse(installationSchemaText());
    const version = new RegExp(properties.extensions.items.properties.version.pattern);
    expect([version.test('1.2.3'), version.test('banana')]).toEqual([true, false]);
    const page = new RegExp(properties.access.properties.else.pattern);
    expect([page.test('https://a.test'), page.test('http://a.test')]).toEqual([true, false]);
  });
});
