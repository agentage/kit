import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type LoadSdk } from './agent/copilot-sdk.js';
import { type AgentDaemon, RUNS, startAgentDaemon } from './test-support/agent-package.js';
import { type SdkSeen, talkingSdk } from './test-support/copilot-run.js';

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
const connected: { host: string; port: number }[] = [];
const lookedUp: string[] = [];
const offMachine = () =>
  [...connected.map(({ host }) => host), ...lookedUp].filter((host) => !LOOPBACK.includes(host));

const notFound = (host: string) =>
  Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });

// net.connect hands over one array [options, callback]; other callers give options or (port, host).
const targetOf = ([first, second]: unknown[]) => {
  const given: unknown = Array.isArray(first) ? first[0] : first;
  if (typeof given === 'object' && given !== null) {
    const { host, port, path } = given as { host?: string; port?: number; path?: string };
    return path ? undefined : { host: host || 'localhost', port: Number(port) };
  }
  if (typeof given === 'string' && Number.isNaN(Number(given))) return undefined;
  return { host: typeof second === 'string' ? second : 'localhost', port: Number(given) };
};

// Every TCP and TLS socket of the process passes here; what leaves the machine is refused.
const recordOutbound = () => {
  const { connect } = net.Socket.prototype;
  const { lookup } = dns;
  const resolve = dns.promises.lookup;
  vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const target = targetOf(args);
    if (target) connected.push(target);
    if (!target || LOOPBACK.includes(target.host)) return Reflect.apply(connect, this, args);
    process.nextTick(() => this.destroy(notFound(target.host)));
    return this;
  });
  vi.spyOn(dns, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => {
    lookedUp.push(host);
    if (LOOPBACK.includes(host)) return Reflect.apply(lookup, dns, [host, ...rest]);
    const done = rest.at(-1) as (err: Error) => void;
    process.nextTick(done, notFound(host));
  }) as typeof dns.lookup);
  vi.spyOn(dns.promises, 'lookup').mockImplementation((async (
    host: string,
    options: dns.LookupOptions = {}
  ) => {
    lookedUp.push(host);
    if (LOOPBACK.includes(host)) return resolve(host, options);
    throw notFound(host);
  }) as typeof dns.promises.lookup);
  syncBuiltinESMExports();
};

let d: AgentDaemon | undefined;
beforeEach(() => {
  connected.length = 0;
  lookedUp.length = 0;
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  recordOutbound();
});
afterEach(async () => {
  await d?.daemon.stop();
  d = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

const daemonWith = async (env: Record<string, string>, sdk?: LoadSdk) => {
  for (const [name, value] of Object.entries({ BASE_URL: '', API_KEY: '', MODEL: '', ...env }))
    vi.stubEnv(`AGENTAGE_AGENT_${name}`, value);
  return (d = await startAgentDaemon(sdk));
};
const hostsIn = (value: unknown): string[] =>
  (JSON.stringify(value).match(/https?:\/\/[^"\\\s]+/g) ?? []).map((url) => new URL(url).hostname);

const closedPort = async (): Promise<number> => {
  const server = net.createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
};

it('the record sees a fetch and a name lookup, and nothing leaves the machine', async () => {
  const port = await closedPort();
  await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow('fetch failed');
  await expect(fetch('https://probe.invalid/')).rejects.toThrow('fetch failed');
  await expect(dns.promises.lookup('name.invalid')).rejects.toThrow('ENOTFOUND');
  expect(connected).toContainEqual({ host: '127.0.0.1', port });
  expect(connected).toContainEqual({ host: 'probe.invalid', port: 443 });
  expect(offMachine()).toEqual(expect.arrayContaining(['probe.invalid', 'name.invalid']));
});

it('fake: a run with a tool call stays on this machine', async () => {
  const { stream, daemon } = await daemonWith({ ENGINE: 'fake' });
  const events = await stream();
  expect(events.map(({ event }) => event)).toContain('tool.completed');
  expect(events.at(-1)).toMatchObject({
    event: 'run.completed',
    data: { output: expect.stringContaining('pong ping') },
  });
  // A port other than the daemon's: the record has its own calls, not only those of the test.
  expect(connected.some(({ port }) => port !== daemon.port)).toBe(true);
  expect(offMachine()).toEqual([]);
});

it('local: the model and the tools that the SDK gets are on this machine', async () => {
  const seen: SdkSeen = {};
  const baseUrl = `http://127.0.0.1:${await closedPort()}/v1`;
  const env = { ENGINE: 'local', BASE_URL: baseUrl, MODEL: 'test' };
  const { stream, daemon } = await daemonWith(env, talkingSdk(seen));
  expect((await stream()).at(-1)).toMatchObject({ event: 'run.completed' });
  const mcp = `http://127.0.0.1:${daemon.port}/mcp/all`;
  expect(seen.session).toMatchObject({
    inference: { providers: [{ baseUrl }] },
    mcp: { servers: { agentage: { url: mcp } } },
  });
  expect(hostsIn(seen.session)).toEqual(['127.0.0.1', '127.0.0.1']);
  expect(offMachine()).toEqual([]);
});

it('copilot: the daemon contacts no host of the platform', async () => {
  const seen: SdkSeen = {};
  const { stream } = await daemonWith({ ENGINE: 'copilot' }, talkingSdk(seen));
  expect((await stream()).at(-1)).toMatchObject({ event: 'run.completed' });
  // What the child process of the real SDK contacts is outside this test.
  expect(offMachine().filter((host) => host.endsWith('agentage.io'))).toEqual([]);
  expect(seen.session).toBeDefined();
  expect(JSON.stringify(seen.session)).not.toMatch(/agentage\.io/);
});

it('local: a model URL off this machine gives no run', async () => {
  const seen: SdkSeen = {};
  const env = { ENGINE: 'local', BASE_URL: 'https://example.com/v1', MODEL: 'test' };
  const { send } = await daemonWith(env, talkingSdk(seen));
  const problem = 'AGENTAGE_AGENT_BASE_URL is not on 127.0.0.1 or localhost';
  const res = await send(RUNS, { input: { question: 'ping' } });
  expect([res.status, await res.json()]).toMatchObject([
    503,
    { error: { code: 'ENGINE_UNAVAILABLE', message: problem } },
  ]);
  expect(await (await send('/agent/_runs')).json()).toMatchObject({ data: [] });
  expect(seen.session).toBeUndefined();
  expect(offMachine()).toEqual([]);
});
