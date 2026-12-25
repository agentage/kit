import { type RunSpec } from '@agentage/extension/agents';
import { type CopilotEvent, type ImportedMessage } from '../agent/copilot-sdk.types.js';
import { type LoadSdk } from '../agent/copilot-sdk.js';

export const copilotSpec = (over: object = {}): RunSpec => {
  const spec: object = {
    agent: {
      ...{ name: 'ask', tools: ['echo'], writes: 'none', prompt: 'Echo.', hash: 'h' },
      extension: { id: 'demo', version: '1.0.0' },
    },
    input: { question: 'Say ping' },
    tools: { kind: 'mcp', url: 'http://127.0.0.1:4243/mcp/demo', allow: ['demo_echo'] },
    model: { provider: 'copilot', name: 'balanced' },
    limits: { turns: 3, seconds: 60, credits: 5 },
    workDir: '/work',
    ...over,
  };
  return spec as RunSpec;
};

export const missingSdk: LoadSdk = () => {
  const err = new Error("Cannot find package '@microsoft/copilot-sdk' imported from x");
  return Promise.reject(Object.assign(err, { code: 'ERR_MODULE_NOT_FOUND' }));
};

export interface SdkSeen {
  runtime?: { baseDirectory: string };
  session?: { model: string };
  // Of the last run: undefined when it was given no earlier turns.
  imported?: ImportedMessage[];
  // The number of children that were started, and that were told to stop.
  clients?: number;
  stopped?: number;
  importFails?: Error;
}

// The event of the runtime when it finds no account.
export const NO_ACCOUNT: CopilotEvent = {
  type: 'session.error',
  timestamp: '',
  data: {
    ...{ errorType: 'authentication', errorCode: 'no_account' },
    message: 'This session is not signed in.',
  },
};

// What the runtime throws when only its first account lookup fails.
export const accountChanged = (state = 'prepared=false, selected=true'): Error => {
  const said = `Session authentication changed (construction: ${state}) during a step`;
  const text = `Request session.create failed with message: SDK session authentication failed: ${said}`;
  return Object.assign(new Error(text), { code: -32603 });
};

// An SDK whose run says `text`; it settles when `turn` does and stops when `stopped` does.
// The first children end with the events in `failed`, or throw the error there at the session start.
export const talkingSdk = (
  seen: SdkSeen,
  { turn = Promise.resolve(), stopped = Promise.resolve() }: Record<string, Promise<void>> = {},
  failed: (CopilotEvent[] | Error)[] = []
): LoadSdk => {
  const said = { type: 'assistant.message', timestamp: '', data: { content: 'pong' } };
  const CopilotClient = class {
    says = failed[seen.clients ?? 0];
    constructor() {
      seen.clients = (seen.clients ?? 0) + 1;
    }
    createSession = async (session: object) => {
      const { says } = this;
      if (says instanceof Error) throw says;
      let tell = (_event: CopilotEvent): void => undefined;
      Object.assign(seen, { session, imported: undefined });
      const importConversation = async ({ events }: { events: ImportedMessage[] }) => {
        if (seen.importFails) throw seen.importFails;
        seen.imported = events;
        events.forEach((event) => tell({ ...event, timestamp: '' }));
      };
      const on = (listener: typeof tell) => ((tell = listener), () => undefined);
      const rpc = { history: { importConversation } };
      const sendAndWait = async () =>
        says ? says.forEach((event) => tell(event)) : (tell(said), turn);
      return { on, rpc, sendAndWait };
    };
    stop = () => ((seen.stopped = (seen.stopped ?? 0) + 1), stopped);
    forceStop = async () => undefined;
  };
  const forSpawnedStdio = (runtime: object) => Object.assign(seen, { runtime });
  return async () => ({ CopilotClient, RuntimeConnection: { forSpawnedStdio } });
};
