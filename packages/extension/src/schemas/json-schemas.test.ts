import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jsonSchemas, schemaText } from './json-schemas.js';

const DIR = resolve(import.meta.dirname, '..', '..', 'schemas');

interface Node {
  description?: string;
  properties?: Record<string, Node>;
  additionalProperties?: Node | boolean;
  items?: Node;
  anyOf?: Node[];
}

// The key paths of a schema that have no description.
const undescribed = (node: Node, path = ''): string[] => [
  ...Object.entries(node.properties ?? {}).flatMap(([key, child]) => [
    ...(child.description ? [] : [`${path}${key}`]),
    ...undescribed(child, `${path}${key}.`),
  ]),
  ...(node.anyOf ?? []).flatMap((branch) => undescribed(branch, path)),
  ...(node.items ? undescribed(node.items, path) : []),
  ...(typeof node.additionalProperties === 'object'
    ? undescribed(node.additionalProperties, `${path}<key>.`)
    : []),
];

describe('JSON schemas', () => {
  it('every key of the manifest has a description', () => {
    const schema = jsonSchemas()['extension-package.schema.json'] as Node;
    expect(undescribed(schema)).toEqual([]);
    expect(undescribed({ properties: { a: { items: { properties: { b: {} } } } } })).toEqual([
      'a',
      'a.b',
    ]);
  });

  it('the committed schemas/ equal what the Zod schemas generate (npm run schemas)', () => {
    for (const [file, schema] of Object.entries(jsonSchemas())) {
      expect(readFileSync(join(DIR, file), 'utf8'), file).toBe(schemaText(schema));
    }
  });

  it('are 2020-12 with an agentage.io $id', () => {
    for (const [file, schema] of Object.entries(jsonSchemas())) {
      expect(schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema['$id']).toBe(`https://agentage.io/schemas/${file}`);
    }
  });
});
