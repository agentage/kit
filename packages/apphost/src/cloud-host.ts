import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import {
  closeNow,
  createLog,
  createRevokedList,
  type Log,
  listen,
} from '@agentage/extension/internal';
import { aliasesOf } from './cloud-alias.js';
import { cloudApp } from './cloud-app.js';
import { ROUTER_PART } from './cloud-health.js';
import { type Drain, drainOf } from './cloud-drain.js';
import { createCloudDiscovery, type DiscoveryOptions } from './cloud-discovery.js';
import { type CloudEnv, cloudEnvOf, programOf } from './cloud-env.js';
import { readCloudFiles } from './cloud-files.js';
import { type CloudRows } from './cloud-installation.js';
import { type ServiceIngest } from './cloud-ingest.js';
import { remoteOf } from './cloud-remote.js';
import { gatewayOf } from './gateway/gateway-route.js';
import { createCloudSession } from './cloud-session.js';
import { pollRevoked } from './revoked-list.js';
import { carriedShellDir } from './shell-package.js';
import { entriesOf, startRuns } from './cloud-run.js';
import { HEARTBEAT_MS, shellEvents } from './shell-events.js';

// Only this cloud entry listens on every interface; the daemon (daemon.ts) binds loopback only.
const EVERY_INTERFACE = '0.0.0.0';

// scheme://user:pass@ becomes scheme://***@ in every log line (the kit masks tokens, not URLs).
export const redactUrls = (text: string): string =>
  text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s:/@"]+:[^\s/@"]+@/gi, '$1***@');

export const cloudLog = (
  version: string,
  write: (line: string) => unknown = (line) => process.stderr.write(line)
): Log =>
  createLog(
    { extension: 'host', part: ROUTER_PART, version },
    (line) => void write(redactUrls(line))
  );

// Sign-in off still starts the host; the line says why (the value is never logged).
export const signInOff = (issuer: string | undefined): string =>
  issuer
    ? 'AGENTAGE_ISSUER refused: not an https origin; sign-in is off'
    : 'AGENTAGE_ISSUER not set; sign-in is off';

export interface CloudHost extends Drain {
  port: number;
  stop(): Promise<void>;
  // One read of every upstream document now (the interval reads every 5 s).
  refresh(): Promise<void>;
}

export interface CloudHostOptions {
  log?: Log;
  // The fetch of the auth calls: session read, exchange, sign-out (a test passes a fake auth).
  fetcher?: typeof fetch;
  discovery?: Pick<DiscoveryOptions, 'readMs' | 'everyMs'>;
  drainMs?: number;
  // Time between two reads of auth's revoked list (default 30 s).
  revokedEveryMs?: number;
  // The shell package folder (a test names one); unset, the carried shell installation.json names.
  shellDir?: string;
}

const ingestOf = ({ extensions }: Pick<CloudRows, 'extensions'>): ServiceIngest =>
  Object.fromEntries(extensions.flatMap((r) => (r.serviceIngest ? [[r.id, r.serviceIngest]] : [])));

const adminRowsOf = ({ extensions }: Pick<CloudRows, 'extensions'>): Set<string> =>
  new Set(extensions.flatMap((r) => (r.admin ? [r.id] : [])));

// The plain admin token is asked only on the exchange-all path and only with the router key.
const checkAdminRows = (rows: Set<string>, env: CloudEnv) => {
  if (rows.size === 0 || (env.exchangeAll && env.routerKey)) return;
  const need = 'needs AGENTAGE_EXCHANGE_ALL=1 and AGENTAGE_ROUTER_KEY_FILE';
  throw new Error(`${env.installationFile}: a row with admin: true ${need}`);
};

// Env and files checked, the first combine done: a throw here refuses the start.
const partsOf = async (environment: NodeJS.ProcessEnv, o: CloudHostOptions) => {
  const env = cloudEnvOf(environment);
  const log = o.log ?? cloudLog(env.build.version);
  if (env.issuer === null) log.warn(signInOff(environment['AGENTAGE_ISSUER']));
  const shellDir = o.shellDir ?? carriedShellDir;
  const read = await readCloudFiles(env.installationFile, env.upstreamsFile, env.own, shellDir);
  const { files, shell } = read;
  if (files.installation.access && env.issuer === null)
    throw new Error(`${env.installationFile}: access needs a sign-in service (AGENTAGE_ISSUER)`);
  const adminRows = adminRowsOf(files.installation);
  checkAdminRows(adminRows, env);
  const accepts = new Set(files.installation.accepts ?? []);
  if (accepts.size > 0 && (!env.exchangeAll || env.issuer === null))
    throw new Error(
      `${env.installationFile}: accepts needs AGENTAGE_EXCHANGE_ALL=1 and AGENTAGE_ISSUER`
    );
  const gateway = gatewayOf(files.installation);
  if (gateway && env.issuer === null)
    throw new Error(`${env.installationFile}: gateway needs a sign-in service (AGENTAGE_ISSUER)`);
  const remote = remoteOf(files.installation, env);
  const aliases = aliasesOf(files.installation, env);
  const entries = entriesOf(files);
  // The discovery is made below; the feed reads it only once a page connects.
  const events = shellEvents(HEARTBEAT_MS, () => discovery.current().document);
  const onChange = () => events.send('extensions', { op: 'update' });
  const { installation } = files;
  const discovery = createCloudDiscovery({
    ...o.discovery,
    installation,
    ...(shell && { shell }),
    program: programOf(env),
    entries,
    own: env.own,
    log,
    onChange,
  });
  const runOptions = {
    files,
    installationFile: env.installationFile,
    own: env.own,
    log,
    discovery,
  };
  const { issuer, own, local, exchangeAll, exchangeBudget, routerKey } = env;
  const fetcher = o.fetcher && { fetcher: o.fetcher };
  const { preferences, hosts, providers } = installation.shell ?? {};
  const revoked = issuer === null ? undefined : createRevokedList(issuer, log, Date.now, o.fetcher);
  const session = createCloudSession({
    issuer,
    own,
    local,
    exchangeAll,
    exchangeBudget,
    ...(routerKey && { routerKey }),
    serviceIngest: ingestOf(installation),
    adminRows,
    accepts,
    ...(preferences && { preferences }),
    ...(hosts && { hosts }),
    ...(providers && { providers }),
    ...(revoked && { revoked }),
    log,
    ...fetcher,
  });
  const host = installation.host;
  return {
    env,
    log,
    events,
    discovery,
    session,
    revoked,
    entries,
    runOptions,
    host,
    shell,
    access: installation.access,
    remote,
    gateway,
    aliases,
    fetcher: o.fetcher,
  };
};

const stopperOf = (server: Server, stopRuns: () => Promise<void>, stopReads: () => void) => {
  let stopped: Promise<void> | undefined;
  const stop = async () => {
    stopReads();
    await stopRuns();
    await closeNow(server);
  };
  return () => (stopped ??= stop());
};

// The cloud start (J.4.4): check env and files, start the runs, listen on every interface.
export const startCloudHost = async (
  environment: NodeJS.ProcessEnv,
  o: CloudHostOptions = {}
): Promise<CloudHost> => {
  const parts = await partsOf(environment, o);
  const stopRuns = await startRuns(parts.runOptions, parts.entries);
  let stop = stopRuns;
  const { draining, drain } = drainOf(() => stop(), o.drainMs);
  const app = cloudApp({ ...parts, draining });
  const server = await listen(app, parts.env.port, EVERY_INTERFACE).catch(async (err) => {
    await stopRuns();
    throw err;
  });
  const { discovery, revoked } = parts;
  // The first read runs beside the start: /health never waits for an upstream.
  void discovery.start();
  const stopPoll = revoked && pollRevoked(revoked, o.revokedEveryMs);
  stop = stopperOf(server, stopRuns, () => {
    discovery.stop();
    stopPoll?.();
  });
  const port = (server.address() as AddressInfo).port;
  return { port, stop, refresh: discovery.refresh, draining, drain };
};
