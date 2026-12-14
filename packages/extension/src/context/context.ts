import { requestScope, sigtermOnce } from '../agcid/current.js';
import { runAsOf, type ActorSource, type RunAs } from '../auth/run-as.js';
import { egressFor, proxyFromEnv, type Egress } from './egress.js';
import { WORK_DIR_ENV, workOf, type Work } from '../work/work.js';
import { dataDirFor } from './data-dir.js';
import { callerOf, type Caller } from '../auth/token-check.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { storeOf } from '../manifest/parts.js';
import { type StoreKind } from '../manifest/primitives.schema.js';
import { createLog, type Log } from '../log/log.js';
import { createSpan, type Span } from '../log/span.js';
import type { HealthCheck } from '../health/health.js';
import { isSharedKey } from '../manifest/qualified-key.js';
import { sharedMembers, type SharedValues } from '../shared/shared-members.js';
import { type DatabaseProvider, type Shared } from '../shared/shared.types.js';
import { type Store } from '../store/store.types.js';
import { type Secrets } from './secrets.js';

export type ServerPartKind = 'pages' | 'api' | 'mcp' | 'worker';

export type SettingValue = string | number | boolean;

export interface ExtensionInfo {
  id: string;
  version: string;
  part: ServerPartKind;
  origin: string;
  commit: string;
  store?: StoreKind;
}

// The platform this deployment trusts: AGENTAGE_ISSUER, AGENTAGE_AUDIENCE.
export interface PlatformInfo {
  issuer: string;
  audience: string;
}

export const NO_PLATFORM: PlatformInfo = Object.freeze({ issuer: '', audience: '' });

// The kit's subset of the host ctx; settings, secrets, setting(), secret() and db() come from Shared.
export interface PartContext extends Shared, RunAs {
  readonly extension: Readonly<ExtensionInfo>;
  // api only: who called, as the token check found it; null on a public route and in other parts.
  readonly auth: { caller(request: object): Caller | null };
  readonly log: Log;
  // Times fn as one span line (name, ms, ok); its value and its throw pass through.
  readonly span: Span;
  readonly store: Store;
  readonly platform: Readonly<PlatformInfo>;
  // Shuts the part down (SIGTERM drain) once the current answer is sent; the orchestrator restarts it.
  readonly exit: () => void;
  // Adds a named check to /health (checks.clickhouse, say): ok, degraded or unavailable.
  readonly health: (name: string, check: HealthCheck) => void;
  // worker only: the work folder of AGENTAGE_WORK_DIR; another part throws FORBIDDEN on use.
  readonly work: Work;
  // A package with a git database: its writable folder on this node (docs/parts.md "Data folder").
  readonly dataDir?: string;
  // The egress proxy for a child process env; {} unless this is an own worker with a proxy.
  readonly egress: Egress;
}

const CHECK_NAME = /^[a-z][a-z0-9-]*$/;

export const healthRegistrar =
  (checks: Record<string, HealthCheck>) =>
  (name: string, check: HealthCheck): void => {
    if (!CHECK_NAME.test(name) || name in checks)
      throw new Error(`health check ${name}: taken or not a-z0-9-`);
    checks[name] = check;
  };

// Inside a request: after its answer (server/request-line.ts); outside one: now.
const exitAfterAnswer =
  (onExit: () => void = sigtermOnce) =>
  (): void => {
    const scope = requestScope.getStore();
    if (scope) scope.exit = true;
    else onExit();
  };

// ctx.store is always there; without a store part in the manifest it says so on first use.
export const NO_STORE: Store = {
  query: async () => {
    throw new Error('this extension declares no store: add parts.store to the manifest');
  },
};

export const settingDefaults = (pkg: ExtensionPackage): Record<string, SettingValue> =>
  Object.fromEntries(
    Object.entries(pkg.agentage.settings ?? {})
      .filter(([key]) => !isSharedKey(key))
      .map(([key, setting]) => [key, setting.default])
  );

export interface ContextInput {
  pkg: ExtensionPackage;
  part: ServerPartKind;
  origin: string;
  commit: string;
  log?: Log;
  settings?: Record<string, SettingValue>;
  store?: Store;
  secrets?: Secrets;
  // shared.<key> and used <owner>.<key> values, as the host resolved them.
  shared?: SharedValues;
  // ctx.db(name); left out, ctx.db() throws UNAVAILABLE.
  databases?: DatabaseProvider;
  // The tokens of ctx.runAs; left out, runAs in a granted part throws UNAVAILABLE.
  actor?: ActorSource;
  platform?: PlatformInfo;
  // The part's /health checks, the same object the health handler reads.
  checks?: Record<string, HealthCheck>;
  // What ctx.exit() does once due; the image's SIGTERM by default, a host's own stop.
  onExit?: () => void;
  // The work folder; process.env.AGENTAGE_WORK_DIR when left out.
  workDir?: string;
  // The host's data folder (AGENTAGE_DATA_DIR): ctx.dataDir when dataDirFor allows it.
  dataDir?: string;
  // The egress proxy URL; HTTPS_PROXY (then https_proxy) read once when left out.
  egressProxy?: string;
}

export const createContext = (input: ContextInput): PartContext => {
  const { pkg, part, origin, commit, store } = input;
  const kind = storeOf(pkg);
  const extension = Object.freeze({
    id: pkg.agentage.id,
    version: pkg.version,
    part,
    origin,
    commit,
    ...(kind && { store: kind }),
  });
  const log = input.log ?? createLog({ extension: pkg.agentage.id, part, version: pkg.version });
  const settings = Object.freeze({ ...settingDefaults(pkg), ...input.settings });
  const auth = Object.freeze({ caller: callerOf });
  const members = sharedMembers({
    id: pkg.agentage.id,
    agentage: pkg.agentage,
    settings,
    secrets: input.secrets ?? {},
    values: input.shared,
    databases: input.databases,
  });
  const span = createSpan(log);
  const platform = Object.freeze({ ...(input.platform ?? NO_PLATFORM) });
  const { runAs, grantFor } = runAsOf(pkg, part, input.actor);
  const dataDir = dataDirFor(pkg, input.dataDir);
  return Object.freeze({
    extension,
    auth,
    log,
    span,
    ...members,
    runAs,
    grantFor,
    store: store ?? NO_STORE,
    platform,
    exit: exitAfterAnswer(input.onExit),
    health: healthRegistrar(input.checks ?? {}),
    work: workOf(part, input.workDir ?? process.env[WORK_DIR_ENV]),
    ...(dataDir && { dataDir }),
    egress: egressFor(pkg.agentage, part, input.egressProxy ?? proxyFromEnv(process.env)),
  });
};
