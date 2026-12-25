import { RunnerError, type RunSpec } from '@agentage/extension/agents';
import { isLoopbackName } from '../cloud-env.js';

export type Env = Record<string, string | undefined>;

// The model of each tier for the Copilot sign-in, in the order of price.
export const COPILOT_MODELS: Record<string, string> = {
  fast: 'claude-haiku-5.5',
  balanced: 'gpt-6.1-terra',
  strong: 'claude-sonnet-5.6',
} satisfies Record<RunSpec['agent']['model'], string>;

const SERVER = 'agentage';
const NO_PROXY = '127.0.0.1,localhost';
const BASE_ENV =
  'PATH LANG TMPDIR TEMP TMP SystemRoot PATHEXT ComSpec NODE_EXTRA_CA_CERTS HTTPS_PROXY HTTP_PROXY https_proxy http_proxy';
const SIGN_IN_ENV =
  'HOME USERPROFILE APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS GH_CONFIG_DIR COPILOT_GITHUB_TOKEN GH_TOKEN GITHUB_TOKEN';

export const tierModel = (name: string): string =>
  (Object.hasOwn(COPILOT_MODELS, name) ? COPILOT_MODELS[name] : undefined) ?? name;

const need = (ok: unknown, message: string): void => {
  if (!ok) throw new RunnerError('spec-invalid', `the Copilot engine: ${message}`);
};

export const isLoopback = (url: string): boolean =>
  URL.canParse(url) && isLoopbackName(new URL(url).hostname);

const pick = (env: Env, names: string): Env =>
  Object.fromEntries(names.split(' ').flatMap((name) => (env[name] ? [[name, env[name]]] : [])));

const ownModel = ({ provider, name, baseUrl = '', apiKey }: RunSpec['model']) => {
  need(provider === 'own-key' || provider === 'local', `no model provider ${provider}`);
  need(baseUrl, `${provider} needs a baseUrl`);
  need(provider === 'local' || apiKey, 'own-key needs an apiKey');
  need(provider === 'own-key' || isLoopback(baseUrl), 'a local model is on 127.0.0.1 or localhost');
  const key = provider === 'own-key' ? { apiKey } : {};
  const providers = [{ name: provider, type: 'openai', baseUrl, ...key }];
  return { model: name, inference: { defaultProvider: provider, providers } };
};

const toolsOf = ({ tools }: RunSpec) => {
  if (tools.kind !== 'mcp') throw new RunnerError('spec-invalid', 'only tools of kind mcp');
  const { url, headers, allow } = tools;
  need(isLoopback(url), 'the MCP url is not on 127.0.0.1 or localhost');
  const names = allow.map((tool) => `${SERVER}-${tool}`);
  const allowed = (ask: { kind: string; serverName?: string; toolName?: string }) =>
    ask.kind === 'mcp' && ask.serverName === SERVER && names.includes(ask.toolName ?? '');
  return {
    mcp: {
      disabledServers: ['github-mcp-server'],
      servers: { [SERVER]: { type: 'http', url, headers, tools: allow } },
    },
    tools: { availableTools: names.map((name) => `mcp:${name}`) },
    permissions: {
      onRequest: (ask: Parameters<typeof allowed>[0]) => ({
        kind: allowed(ask) ? 'approve-once' : 'reject',
      }),
    },
  };
};

// Every privacy rule of a run is in this result: who gets the text, which tools exist, what is off.
export const copilotOptionsOf = (spec: RunSpec, env: Env = {}) => {
  const { model, agent, workDir } = spec;
  const signIn = model.provider === 'copilot';
  // With no sign-in the child gets no home of the user, so it finds no account there.
  const home = signIn ? pick(env, SIGN_IN_ENV) : { HOME: workDir, USERPROFILE: workDir };
  const quiet = { COPILOT_TELEMETRY_DISABLED: 'true', NO_PROXY, no_proxy: NO_PROXY };
  return {
    client: {
      mode: 'empty',
      github: { useLoggedInUser: signIn },
      observability: { logLevel: 'none' },
    },
    runtime: {
      baseDirectory: workDir,
      args: ['--no-remote', '--no-remote-export'],
      env: { ...pick(env, BASE_ENV), ...home, ...quiet },
    },
    session: {
      ...(signIn ? { model: tierModel(model.name) } : ownModel(model)),
      workingDirectory: workDir,
      systemMessage: { mode: 'replace', content: agent.prompt },
      github: { telemetryEnabled: false, capi: { enabled: signIn } },
      ...toolsOf(spec),
      events: { streaming: true },
    },
  };
};
