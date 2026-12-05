import { fail } from '@agentage/extension/internal';

// Spec 3.3: JSON with two tagged forms both ways; a SQL value is null, a finite number, text, bigint or bytes.
export type SqlValue = null | number | string | bigint | Uint8Array;

const INT64 = [-(2n ** 63n), 2n ** 63n - 1n] as const;
const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const bad = (message: string) => fail('VALIDATION_ERROR', message);

// A reply value as JSON (a postgres boolean, a node:sqlite null-prototype row): a Date is its ISO text (no third tag); an object or array is walked.
export const encodeValue = (value: unknown): unknown => {
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString('base64') };
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(encodeValue);
  if (isPlain(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeValue(v)]));
  throw new Error(`a ${typeof value} value has no JSON form`);
};

const decodeTag = (tag: Record<string, unknown>): bigint | Uint8Array => {
  const [key, text] = Object.entries(tag)[0] ?? [];
  if (Object.keys(tag).length !== 1 || typeof text !== 'string') throw bad('a tag has one key');
  if (key === '$bigint' && /^(0|-?[1-9]\d{0,18})$/.test(text)) {
    const n = BigInt(text);
    if (n >= INT64[0] && n <= INT64[1]) return n;
  }
  const bytes = key === '$bytes' ? Buffer.from(text, 'base64') : undefined;
  if (bytes && bytes.toString('base64') === text) return new Uint8Array(bytes);
  throw bad(`not a value: ${key}`);
};

// A parameter from JSON: strict, so a boolean, a nested object or a loose tag never reaches SQL.
export const decodeValue = (value: unknown): SqlValue => {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (isPlain(value)) return decodeTag(value);
  throw bad(`a ${typeof value} is not a SQL value`);
};
