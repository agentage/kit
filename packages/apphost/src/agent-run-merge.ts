import { runCursorOf } from '@agentage/extension/internal';
import { z } from 'zod';

// By extension id: the cursor of its last run that the caller has. An id that is not here has none yet.
export type Places = Record<string, string>;

const PlacesSchema = z.record(z.string(), z.string().min(1).max(200));

// The page of one extension; its rows are newest first, each one of its own agents.
export const pageSchemaOf = (id: string) =>
  z.object({
    data: z.array(
      z.looseObject({
        id: z.string(),
        agent: z.string().startsWith(`${id}/`),
        startedAt: z.iso.datetime(),
      })
    ),
    meta: z.object({ nextCursor: z.string().nullable(), total: z.int().nonnegative() }),
  });

export type SourcePage = z.infer<ReturnType<typeof pageSchemaOf>> & { id: string };
type Row = SourcePage['data'][number];

const encode = (places: Places): string =>
  Buffer.from(JSON.stringify(places)).toString('base64url');

// Undefined for a text that this host did not write.
export const placesOf = (cursor: string): Places | undefined => {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    return PlacesSchema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
};

const headTime = ({ data }: SourcePage): number => Date.parse(data[0]?.startedAt ?? '');

// Only the heads are compared, so the rows of one extension keep the order that its cursor needs.
const takeNewest = (pages: SourcePage[], limit: number) => {
  const left = pages.map((page) => ({ ...page, data: [...page.data] }));
  const rows: Row[] = [];
  const last: Places = {};
  while (rows.length < limit) {
    const [next] = left
      .filter(({ data }) => data.length > 0)
      .toSorted((a, b) => headTime(b) - headTime(a));
    const row = next?.data.shift();
    if (!next || !row) break;
    rows.push(row);
    last[next.id] = runCursorOf(row.id);
  }
  return { rows, last, left };
};

// An extension that gave no row keeps its place, so a later page has no run twice and leaves none out.
export const mergePages = (pages: SourcePage[], limit: number, from: Places = {}) => {
  const { rows, last, left } = takeNewest(pages, limit);
  const more = left.some(({ data, meta }) => data.length > 0 || meta.nextCursor !== null);
  const total = pages.reduce((sum, { meta }) => sum + meta.total, 0);
  return { rows, meta: { nextCursor: more ? encode({ ...from, ...last }) : null, total } };
};
