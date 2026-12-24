// A Markdown table of the keys of a JSON Schema: key path, type, default, meaning.
const isObject = (node) => node.type === 'object';

const range = (min, max, unit = '') => {
  if (min === undefined && max === undefined) return '';
  if (min === undefined) return ` up to ${max}${unit}`;
  return max === undefined ? ` from ${min}${unit}` : ` ${min} to ${max}${unit}`;
};

const words = (values) => values.map((v) => `\`${v}\``).join(', ');

const arrayType = (node) => {
  const { minItems: min, maxItems: max } = node;
  const size = max === undefined && min !== undefined ? ` ${min} or more` : range(min, max);
  return `list${size && ` (${size.trim()})`} of ${typeOf(node.items ?? {})}`;
};

const objectType = ({ properties, additionalProperties: value }) =>
  typeof value === 'object' && !properties ? `map of \`<key>\` to ${typeOf(value)}` : 'object';

const scalarType = (node) => {
  const type = [node.type ?? 'any'].flat().join(' or ');
  if (type === 'string') return `string${range(node.minLength, node.maxLength, ' characters')}`;
  // zod writes the safe integer bounds when a schema sets none.
  const bound = (n) => (Math.abs(n) === Number.MAX_SAFE_INTEGER ? undefined : n);
  return `${type}${range(bound(node.minimum), bound(node.maximum))}`;
};

export const typeOf = (node) => {
  if (node.const !== undefined) return `\`${node.const}\``;
  if (node.enum) return words(node.enum);
  if (node.anyOf) return [...new Set(node.anyOf.map(typeOf))].join(' or ');
  if (node.type === 'array') return arrayType(node);
  return isObject(node) ? objectType(node) : scalarType(node);
};

const defaultOf = (node, need) =>
  node.default === undefined ? need : `\`${JSON.stringify(node.default)}\``;

const keyRows = (key, node, need) => [
  { key, type: typeOf(node), fallback: defaultOf(node, need), meaning: node.description ?? '' },
  ...below(key, node),
];

const needOf = (node, name, siblings) => {
  const needs = (form) => (form.required ?? []).includes(name);
  if (!needs(node)) return '';
  return siblings.every(needs) ? 'required' : 'required in its form';
};

// A key that is refused on purpose (z.never) is no key of the table.
const isAllowed = ([, child]) => child.not === undefined;

// The keys under a node: its properties, the values of a map, the items of a list, each form of a union.
const below = (path, node, siblings = []) => [
  ...Object.entries(node.properties ?? {})
    .filter(isAllowed)
    .flatMap(([name, child]) =>
      keyRows(path ? `${path}.${name}` : name, child, needOf(node, name, siblings))
    ),
  ...(node.anyOf ?? []).flatMap((form, _, forms) => below(path, form, forms.filter(isObject))),
  ...(node.items ? below(`${path}[]`, node.items) : []),
  ...(typeof node.additionalProperties === 'object'
    ? below(`${path}.<key>`, node.additionalProperties)
    : []),
];

// Two forms of a union may share a key: the first one gives the row.
export const rowsOf = (schema) => {
  const rows = below('', schema);
  return rows.filter((row, at) => rows.findIndex((r) => r.key === row.key) === at);
};

const cell = (text) => text.replaceAll('|', '\\|');

export const keyTable = (schema) =>
  [
    '| Key | Type | Default | Meaning |',
    '| --- | --- | --- | --- |',
    ...rowsOf(schema).map(
      (r) => `| \`${r.key}\` | ${cell(r.type)} | ${r.fallback} | ${cell(r.meaning)} |`
    ),
  ].join('\n');
