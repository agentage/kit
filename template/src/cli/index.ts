import { type CliContext } from '@agentage/extension';

// One handler per command in agentage.commands: `agentage ping` calls the api route /ping.
export function create({ out, client }: CliContext) {
  return {
    ping: async () => {
      const { msg } = (await client.api('get', '/ping')) as { msg: string };
      out.log(msg);
    },
  };
}
