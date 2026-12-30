import { CommitSchema, type Program } from '@agentage/extension/internal';
import { PROGRAM_VERSION } from './program-version.js';
import { routerKeyOf } from './router-key.js';

// What the cloud entry reads of its environment; a bad value refuses the start, never a guess.
export interface CloudEnv {
  // new URL(AGENTAGE_URL).origin: the origin of this host's own pages.
  own: string;
  issuer: string | null;
  // LOCAL_FLAG=1: the local run of an app host (app host repo scripts/local.mjs); never in a stack.
  local: boolean;
  port: number;
  installationFile: string;
  upstreamsFile: string;
  // AGENTAGE_EXCHANGE_ALL=1: every part credential is exchanged (cloud-swap.ts); default off.
  exchangeAll: boolean;
  // AGENTAGE_EXCHANGE_BUDGET: exchanges per 15 minutes auth allows this router; default 3000.
  exchangeBudget: number;
  // AGENTAGE_ROUTER_KEY_FILE: the file with the router key sent to auth on an exchange; unset, none.
  routerKey?: string;
  // AGENTAGE_CORE_URL: core, and the site of every remote api row (cloud-remote.ts); unset, none.
  core?: string;
  build: { version: string; commit: string; buildTime: string };
}

// The stub router's name: app host repo check-stacks already refuses it in every stack.
export const LOCAL_FLAG = 'STUB_LOOPBACK_HTTP';
const MOUNTED = '/run/agentage';
const LOOPBACK = /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.localhost)$/;

export const isLoopbackName = (hostname: string): boolean => LOOPBACK.test(hostname);

// The origin of a URL with no path, query, fragment, user or password, in one of the protocols.
const originIn = (value: string | undefined, protocols: string[]): URL | undefined => {
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const bare = !url.username && !url.password && url.origin === value.replace(/\/$/, '');
  return bare && protocols.includes(url.protocol) ? url : undefined;
};

export const httpsOrigin = (value: string | undefined): string | undefined =>
  originIn(value, ['https:'])?.origin;

// An https origin; in a local run also an http one on a loopback name.
const originOf = (env: NodeJS.ProcessEnv, name: string, local: boolean): string => {
  const url = originIn(env[name], local ? ['https:', 'http:'] : ['https:']);
  if (url && (url.protocol === 'https:' || isLoopbackName(url.hostname))) return url.origin;
  throw new Error(`${name}: not an https origin (no path)`);
};

// The stub router's rule: an https AGENTAGE_URL names <host>.<domain> (never https://localhost).
const ownOf = (env: NodeJS.ProcessEnv, local: boolean): string => {
  const own = originOf(env, 'AGENTAGE_URL', local);
  const url = new URL(own);
  if (url.protocol === 'https:' && !/^[a-z0-9-]+\./.test(url.hostname))
    throw new Error('AGENTAGE_URL: not an https://<host>.<domain> origin');
  return own;
};

// The issuer as an https origin; in a local run also http on a loopback or one-label name (the dev
// issuer is the compose service `issuer`), never on a public name. Else no sign-in.
export const issuerOf = (value: string | undefined, local: boolean): string | null => {
  const url = originIn(value, local ? ['https:', 'http:'] : ['https:']);
  if (!url) return null;
  const near = isLoopbackName(url.hostname) || /^[a-z0-9-]+$/.test(url.hostname);
  return url.protocol === 'https:' || near ? url.origin : null;
};

export const portOf = (value = '3000'): number => {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`PORT "${value}": not a port from 0 to 65535`);
  return port;
};

// VERSION and COMMIT_SHA name this program's release: a VERSION of another program refuses.
const buildOf = (env: NodeJS.ProcessEnv) => {
  const version = env['VERSION'] ?? PROGRAM_VERSION;
  if (version !== PROGRAM_VERSION)
    throw new Error(`VERSION ${version}: not the version of this program, ${PROGRAM_VERSION}`);
  return {
    version,
    commit: env['COMMIT_SHA'] ?? 'unknown',
    buildTime: env['BUILD_TIME'] ?? 'unknown',
  };
};

// The program line of the host document: only with a full commit sha (an image build has one).
export const programOf = ({ build }: Pick<CloudEnv, 'build'>): Program | undefined =>
  CommitSchema.safeParse(build.commit).success
    ? { version: build.version, commit: build.commit }
    : undefined;

// Read only for the remote api rows; a set value is always checked, as the estate sets it on every host.
const coreOf = (env: NodeJS.ProcessEnv, local: boolean): string | undefined =>
  env['AGENTAGE_CORE_URL'] === undefined ? undefined : originOf(env, 'AGENTAGE_CORE_URL', local);

const exchangeAllOf = (value = '0'): boolean => {
  if (!['0', '1'].includes(value)) throw new Error(`AGENTAGE_EXCHANGE_ALL "${value}": not 1 or 0`);
  return value === '1';
};

const budgetOf = (value = '3000'): number => {
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error(`AGENTAGE_EXCHANGE_BUDGET "${value}": not a count`);
  return Number(value);
};

// The start checks of the cloud entry (J.4.4): AGENTAGE_URL is an https origin.
export const cloudEnvOf = (env: NodeJS.ProcessEnv): CloudEnv => {
  const local = env[LOCAL_FLAG] === '1';
  const core = coreOf(env, local);
  const routerKey = routerKeyOf(env['AGENTAGE_ROUTER_KEY_FILE']);
  return {
    own: ownOf(env, local),
    issuer: issuerOf(env['AGENTAGE_ISSUER'], local),
    local,
    port: portOf(env['PORT']),
    installationFile: env['AGENTAGE_INSTALLATION_FILE'] ?? `${MOUNTED}/installation.json`,
    upstreamsFile: env['AGENTAGE_UPSTREAMS_FILE'] ?? `${MOUNTED}/upstreams.json`,
    exchangeAll: exchangeAllOf(env['AGENTAGE_EXCHANGE_ALL']),
    exchangeBudget: budgetOf(env['AGENTAGE_EXCHANGE_BUDGET']),
    ...(routerKey && { routerKey }),
    ...(core && { core }),
    build: buildOf(env),
  };
};
