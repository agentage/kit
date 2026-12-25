// The part of the SDK that the engine uses; the package is an optional peer.
export interface CopilotEvent {
  type: string;
  timestamp: string;
  data: Record<string, unknown>;
}

// A record of an earlier conversation; the runtime adds it to the session and runs no model.
export type ImportedMessage =
  | { type: 'user.message'; data: { content: string } }
  | { type: 'assistant.message'; data: { messageId: string; content: string } };

export interface CopilotSession {
  rpc: { history: { importConversation(params: { events: ImportedMessage[] }): Promise<void> } };
  on(listener: (event: CopilotEvent) => void): () => void;
  sendAndWait(message: { prompt: string }, timeoutMs: number): Promise<unknown>;
}

export interface CopilotClient {
  createSession(config: object): Promise<CopilotSession>;
  stop(): Promise<unknown>;
  forceStop(): Promise<void>;
}

export interface CopilotSdk {
  CopilotClient: new (config: object) => CopilotClient;
  RuntimeConnection: { forSpawnedStdio(config: object): unknown };
}
