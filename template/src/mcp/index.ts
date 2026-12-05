import { type McpContext } from '@agentage/extension';
import { z } from 'zod';
import { notesOf } from './notes.js';

const Note = z.object({ id: z.int(), text: z.string(), createdAt: z.string() });

// The kit serves these tools as {id}_list_notes and {id}_add_note on POST /mcp.
export function create({ tool, store, extension }: McpContext) {
  const notes = notesOf(extension.store ? store : undefined);
  const owner = (caller: { sub: string } | null) => caller?.sub ?? 'local';
  tool(
    'list_notes',
    {
      description: 'List my notes, newest first',
      scope: 'read',
      input: z.object({ limit: z.int().min(1).max(100).default(20) }),
      output: z.object({ notes: z.array(Note) }),
    },
    async ({ limit }, caller) => ({ notes: await notes.list(owner(caller), limit) })
  );
  tool(
    'add_note',
    {
      description: 'Add a note',
      scope: 'write',
      input: z.object({ text: z.string().trim().min(1).max(500) }),
      output: Note,
    },
    ({ text }, caller) => notes.add(owner(caller), text)
  );
}
