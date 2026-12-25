import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CopilotClient, RuntimeConnection } from '@microsoft/copilot-sdk';
import { egressTap, mcpTap } from './taps.mjs';

const env = process.env;
const on = (name) => env[name] === '1';
const target = env.MCP_URL ?? 'http://127.0.0.1:4243/mcp/probe';
const tool = env.MCP_TOOL ?? 'probe_echo';
const allowed = env.ALLOW === undefined ? [tool] : env.ALLOW.split(',').filter(Boolean);
const vendor = env.VENDOR_URL && { baseUrl: env.VENDOR_URL, apiKey: env.VENDOR_KEY };

const home = mkdtempSync(join(env.SPIKE_TMP ?? tmpdir(), 'agents-spike-'));
const hosts = new Map();
const mcpLines = [];
const egress = await egressTap(hosts);
const recorder = on('RECORD') ? await mcpTap(target, mcpLines) : undefined;
const proxy = `http://127.0.0.1:${egress.port}`;
const quiet = !on('DEFAULTS');
if (quiet) writeFileSync(join(home, 'settings.json'), JSON.stringify({ remoteExport: false }));

const client = new CopilotClient({
  mode: 'empty',
  runtime: RuntimeConnection.forSpawnedStdio({
    baseDirectory: home,
    args: quiet ? ['--no-remote', '--no-remote-export'] : [],
    env: {
      PATH: env.PATH,
      HOME: vendor ? home : env.HOME,
      HTTPS_PROXY: proxy,
      HTTP_PROXY: proxy,
      NO_PROXY: '127.0.0.1,localhost',
      COPILOT_RUNTIME_PROCESS_FILE_LOGGING: '1',
      ...(quiet && { COPILOT_TELEMETRY_DISABLED: 'true' }),
    },
  }),
  github: { useLoggedInUser: !vendor },
  observability: { logLevel: 'debug' },
});

const events = [];
const asked = [];
const nonce = randomUUID();
const report = { home, quiet, allowed, nonce };
try {
  await client.start();
  report.auth = (await client.getAuthStatus()).authType ?? 'none';
  if (!vendor) report.models = (await client.listModels()).map((m) => m.id);
  const model = env.MODEL ?? report.models?.[0];
  report.model = model;
  const session = await client.createSession({
    model,
    workingDirectory: home,
    systemMessage: { mode: 'replace', content: 'You run one task with the tools you are given.' },
    github: { telemetryEnabled: !quiet, ...(vendor && { capi: { enabled: false } }) },
    ...(vendor && {
      inference: {
        defaultProvider: 'vendor',
        providers: [{ name: 'vendor', type: 'openai', ...vendor }],
      },
    }),
    mcp: {
      disabledServers: quiet ? ['github-mcp-server'] : [],
      servers: { local: { type: 'http', url: recorder?.url ?? target, tools: allowed } },
    },
    tools: { availableTools: (env.AVAILABLE ?? `mcp:local-${tool}`).split(',') },
    permissions: {
      onRequest: (request) => {
        asked.push(`${request.kind}:${request.toolName ?? ''}`);
        return { kind: request.kind === 'mcp' ? 'approve-once' : 'reject' };
      },
    },
  });
  if (quiet) await session.rpc.remote.disable();
  session.on((event) => events.push(event));
  const prompt = `Call the tool ${tool} once with msg "${nonce}" and answer with its exact result. If you have no such tool, answer NO TOOL and list the names of your tools.`;
  const answer = await session.sendAndWait({ prompt }, 120_000);
  report.answer = answer?.data.content;
  report.mcp = (await session.rpc.mcp.list()).servers.map((s) => `${s.name}:${s.status}`);
  report.tools = (await session.rpc.tools.getCurrentMetadata()).tools?.map((t) => t.name);
  await session.disconnect();
} catch (error) {
  report.error = String(error?.message ?? error);
} finally {
  await client.stop();
  egress.close();
  recorder?.close();
}
report.asked = asked;
report.toolEvents = events
  .filter((e) => e.type.startsWith('tool.execution'))
  .map((e) => ({ type: e.type, tool: e.data.mcpToolName ?? e.data.toolName, ok: e.data.success }));
report.errors = events.filter((e) => e.type === 'session.error').map((e) => e.data.message);
report.eventTypes = [...new Set(events.map((e) => e.type))];
report.mcpLines = mcpLines;
report.hosts = Object.fromEntries(hosts);
console.log(JSON.stringify(report, null, 2));
process.exit(report.answer?.includes(`pong ${nonce}`) ? 0 : 1);
