import { type CliContext } from '@agentage/extension';

type Note = Record<string, unknown>;

// One handler per command in agentage.commands: `agentage notes` lists my notes through the api.
export function create({ out, client }: CliContext) {
  return {
    notes: async () => {
      const notes = (await client.api('get', '/notes')) as Note[];
      if (notes.length) out.table(notes);
      else out.log('no notes yet');
    },
  };
}
