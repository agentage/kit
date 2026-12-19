import { type ArgValue } from '../command/args.js';
import { type Caller } from '../auth/token-check.js';
import { type CliClient, type CliContext } from '../command/command.types.js';
import { createOut } from '../command/out.js';
import { createSpan, type SpanRecord } from '../log/span.js';
import { packageExtension } from './package-extension.js';
import { testMembers, type TestMembersOptions } from './test-members.js';
import { recordingLog, type LogEntry } from './recording-log.js';
import { makeTempFolder, removeTempFolder } from './test-temp-folders.js';

export type ClientCall =
  | { kind: 'api'; method: string; path: string; input?: unknown }
  | { kind: 'tool'; name: string; args?: Record<string, unknown> };

export interface TestCommandContext extends CliContext {
  readonly output: { stdout: string[]; stderr: string[] };
  readonly exitCode: number | undefined;
  readonly logs: LogEntry[];
  readonly spans: SpanRecord[];
  // Every ctx.client call in order; the answers come from options.client.
  readonly calls: ClientCall[];
  // Closes the databases ctx.db() opened and removes the temp folders of the context.
  close(): Promise<void>;
}

export interface TestCommandOptions extends TestMembersOptions {
  args: Record<string, ArgValue>;
  extension?: { id?: string; version?: string };
  json?: boolean;
  // null for a run without a signed-in user.
  user?: Caller | null;
  client?: Partial<CliClient>;
}

// One recorded line per line written, the trailing newline dropped.
const lines = (into: string[]) => (text: string) =>
  void into.push(...text.replace(/\n$/, '').split('\n'));

const recordingClient = (calls: ClientCall[], answers: Partial<CliClient> = {}): CliClient => ({
  api: async (method, path, input) => {
    calls.push({ kind: 'api', method, path, ...(input === undefined ? {} : { input }) });
    return answers.api?.(method, path, input);
  },
  tool: async (name, args) => {
    calls.push({ kind: 'tool', name, ...(args === undefined ? {} : { args }) });
    return answers.tool?.(name, args);
  },
});

// A throwaway owner-only folder, made on first read like the real one.
const lazyDir = () => {
  let dir: string | undefined;
  return {
    get: () => (dir ??= makeTempFolder('agentage-cli-')),
    remove: () => {
      if (dir) removeTempFolder(dir);
    },
  };
};

const recorded = (options: TestCommandOptions) => {
  const output = { stdout: [] as string[], stderr: [] as string[] };
  const json = options.json ?? false;
  const out = createOut({ json, stdout: lines(output.stdout), stderr: lines(output.stderr) });
  return {
    out,
    output,
    logs: [] as LogEntry[],
    spans: [] as SpanRecord[],
    calls: [] as ClientCall[],
  };
};

export const commandContext = (options: TestCommandOptions): TestCommandContext => {
  const { out, output, logs, spans, calls } = recorded(options);
  const { id = 'test', version = '0.0.0' } = packageExtension();
  const extension = { id, version, ...options.extension, part: 'cli' as const };
  const fixedUser = { sub: 'usr_test', scopes: [`${extension.id}:read`] };
  const dir = lazyDir();
  const log = recordingLog(logs);
  const { members, dbs } = testMembers(options, extension.id, 'cli');
  return {
    ...members,
    close: async () => {
      await dbs.close();
      dir.remove();
    },
    ...{ extension, args: { ...options.args }, out, output, logs, spans, calls },
    log,
    span: createSpan(log, spans),
    user: options.user === undefined ? fixedUser : options.user,
    client: recordingClient(calls, options.client),
    get dir() {
      return dir.get();
    },
    get exitCode() {
      return out.exitCode;
    },
  };
};
