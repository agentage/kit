// The part of the SDK that the engine uses; the package is an optional peer.
export interface CopilotEvent {
  type: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface CopilotSession {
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
