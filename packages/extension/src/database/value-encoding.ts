import { fail } from '../envelope/envelope.js';

// Data service spec 3.3: JSON with two tagged forms both ways, the same on the service and the client.
const INT64 = [-(2n ** 63n), 2n ** 63n - 1n] as const;
const TAGS = ['$bigint', '$bytes'];

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

// A value as JSON (a postgres boolean, a node:sqlite null-prototype row): a Date is its ISO text; an object or array is walked.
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
  if (Object.keys(tag).length !== 1 || typeof text !== 'string')
    throw fail('VALIDATION_ERROR', 'a tag has one key');
  if (key === '$bigint' && /^(0|-?[1-9]\d{0,18})$/.test(text)) {
    const n = BigInt(text);
    if (n >= INT64[0] && n <= INT64[1]) return n;
  }
  const bytes = key === '$bytes' ? Buffer.from(text, 'base64') : undefined;
  if (bytes && bytes.toString('base64') === text) return new Uint8Array(bytes);
  throw fail('VALIDATION_ERROR', `not a value: ${key}`);
};

const isTag = (v: Record<string, unknown>): boolean => {
  const keys = Object.keys(v);
  return keys.length === 1 && TAGS.includes(keys[0] ?? '') && typeof v[keys[0] ?? ''] === 'string';
};

// A reply from JSON: rows and objects are walked, each tag turns back into a bigint or bytes.
export const decodeReply = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(decodeReply);
  if (!isPlain(value)) return value;
  if (isTag(value)) return decodeTag(value);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeReply(v)]));
};
