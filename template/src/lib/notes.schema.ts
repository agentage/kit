import { z } from 'zod';

export const NoteInput = z.object({ text: z.string().trim().min(1).max(500) });
export const NoteQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
export const Note = z.object({ id: z.int(), text: z.string(), createdAt: z.string() });
export type Note = z.infer<typeof Note>;
