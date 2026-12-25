import { z } from 'zod';
import { type Instructions } from './tools.js';

const DAY_MS = 86_400_000;

const CacheSchema = z.strictObject({
  ttlMs: z.int().min(0).max(DAY_MS),
  cacheScope: z.enum(['public', 'private']),
});

const InfoSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  title: z.string().min(1).max(100).optional(),
  websiteUrl: z.url({ protocol: /^https?$/ }).optional(),
  instructions: z
    .custom<Instructions>(
      (v) => typeof v === 'string' || typeof v === 'function',
      'a text or a function'
    )
    .optional(),
  cache: z
    .strictObject({ list: CacheSchema.optional(), result: CacheSchema.optional() })
    .optional(),
});

export type CacheHint = z.infer<typeof CacheSchema>;
// How /connector/{id} names itself, and how long a client may keep its tool list and its results.
export type ConnectorInfo = z.infer<typeof InfoSchema>;

export const parseConnectorInfo = (value: ConnectorInfo): ConnectorInfo => {
  const parsed = InfoSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new Error(`connectorInfo: ${z.prettifyError(parsed.error)}`);
};

// A tool result is no cacheable result of the protocol: its hint rides in _meta only.
export const hinted = <T extends object>(result: T, hint: CacheHint | undefined): T => {
  const { _meta } = result as { _meta?: Record<string, unknown> };
  return hint ? { ...result, _meta: { ..._meta, ...hint } } : result;
};

// A list has the hint at the top level, and in _meta for a client that reads only that.
export const hintedList = <T extends object>(result: T, hint: CacheHint): T => ({
  ...hinted(result, hint),
  ...hint,
});
