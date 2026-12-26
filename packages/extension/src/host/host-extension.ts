import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Express } from 'express';
import { type PlatformInfo } from '../context/context.js';
import { type DatabaseProvider } from '../shared/shared.types.js';
import { type BuildInfo } from '../discovery/discovery.js';
import { healthBody } from '../health/health.js';
import { type HealthBody } from '../health/health.schema.js';
import { createLog, type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { type HostPartKind } from '../manifest/parts.js';
import { readManifest } from '../manifest/read-manifest.js';
import { buildInfoFromEnv, type Env } from '../runtime/build-info.js';
import { type PartAppBase } from '../server/app.js';
import { hostClockRate } from '../worker/clock.js';
import { localOnly } from './guard.js';
import { hostPartsOf, type HostedParts, type Hosting } from './host-parts.js';
import { openHostStore, STORE_OPEN_MS } from './host-store.js';
import { hostStoreChecks } from './host-url-store.js';
import { openStore } from './open-store.js';

export interface HostOptions {
  dataDir: string;
  // Holds the store lock (run/{id}/store.lock); unset: the lock is <dataDir>.lock, as before.
  runDir?: string;
  settings?: Record<string, unknown>;
  secrets?: Record<string, string>;
  // shared.<key> and used <owner>.<key> values, qualified; secrets here only without a secrets folder.
  shared?: { settings?: Record<string, unknown>; secrets?: Record<string, string> };
  // ctx.db(name) of every part; left out, ctx.db() throws UNAVAILABLE.
  databases?: DatabaseProvider;
  onExit?: () => void;
  // ctx.extension.origin; http://127.0.0.1 when left out.
  origin?: string;
  // ctx.platform (issuer, audience), as a part image reads it; empty when left out.
  platform?: PlatformInfo;
  // The daemon's guard: a Host of 127.0.0.1 or localhost at the port, a local Origin, no cross-site fetch.
  localOnly?: boolean;
  // Other local ports the guard lets a caller name: the daemon's, for the requests it forwards.
  localPorts?: number[];
  // The wait for the store to open, STORE_OPEN_MS when left out; past it /health says unavailable.
  storeOpenMs?: number;
  // AGENTAGE_STORE_URL_FILE: postgres or clickhouse in place of PGlite (G1, G2); git: its push remote.
  storeUrlFile?: string;
  // Only these server parts (AGENTAGE_PARTS); each must be a part of the package. All when left out.
  parts?: HostPartKind[];
  // AGENTAGE_MAIN_URL: where a worker that serves agents calls their tools.
  mainUrl?: string | undefined;
  // AGENTAGE_WORKER_URL: where a main service forwards the requests to its agents.
  workerUrl?: string | undefined;
}

export interface HostedExtension {
  id: string;
  version: string;
  // The server parts this process runs, in order: api, mcp, worker.
  parts: HostPartKind[];
  app: Express;
  // Cancels the agent runs and lets none start; resolves when each has its final record.
  endRuns(): Promise<void>;
  stop(): Promise<void>;
  health(): Promise<HealthBody>;
}

// What the entry adds: secrets from a folder (as /run/secrets), and a token check off loopback.
export interface HostExtras {
  secretsDir?: string;
  guard?: (pkg: ExtensionPackage, log: Log) => Promise<Partial<PartAppBase>>;
  // The image's COMMIT_SHA and BUILD_TIME for /health; zeros when left out.
  build?: BuildInfo;
}

const once = (fn: () => void): (() => void) => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
};

const baseOf = async (h: Hosting): Promise<PartAppBase> => {
  const guard = (await h.extras.guard?.(h.pkg, h.log)) ?? {};
  const checks = { ...hostStoreChecks(h.store), ...guard.checks };
  const resolved = { instance: randomBytes(4).toString('hex'), startedAt: Date.now() };
  const clockRate = hostClockRate();
  const guards = h.opts.localOnly ? [localOnly(undefined, h.opts.localPorts)] : undefined;
  const { pkg, log, build, onExit } = h;
  return { pkg, log, build, onExit, guards, ...guard, checks, clockRate, ...resolved };
};

// A running job ends before the store closes, within the daemon's 5 s before SIGKILL.
export const JOB_STOP_MS = 3_000;

// The jobs stop before the store closes: a tick never writes to a closed store.
const hostedOf = (h: Hosting, hosted: HostedParts, base: PartAppBase): HostedExtension => {
  const { id } = h.pkg.agentage;
  const { version } = h.pkg;
  const { app, parts } = hosted;
  const { instance = '', startedAt = 0, build, checks, clockRate } = base;
  const at = { instance, startedAt, clockRate };
  const health = () =>
    healthBody({ extension: id, part: 'api', parts, version, build, checks, ...at });
  let stopped: Promise<void> | undefined;
  const close = async () => {
    await Promise.race([hosted.stop(), sleep(JOB_STOP_MS, undefined, { ref: false })]);
    await h.store?.close();
  };
  const stop = () => (stopped ??= close());
  return { id, version, parts, app, health, endRuns: hosted.endRuns, stop };
};

// BUILD_TIME of an image, else the installed package's time: the same across restarts.
export const hostBuildInfo = async (env: Env, dir: string): Promise<BuildInfo> =>
  buildInfoFromEnv(env, (await stat(join(dir, 'package.json'))).mtime);

// hostExtension with the extras of the entry (dist/host/main.js).
export const hostWith = async (dir: string, opts: HostOptions, extras: HostExtras) => {
  const pkg = await readManifest(dir);
  const log = createLog({ extension: pkg.agentage.id, part: 'api', version: pkg.version });
  const openMs = opts.storeOpenMs ?? STORE_OPEN_MS;
  const at = { dir, dataDir: opts.dataDir, runDir: opts.runDir, openMs };
  const store =
    (await openStore(pkg, { ...at, file: opts.storeUrlFile }, log)) ??
    (await openHostStore(pkg, at, log));
  const onExit = once(opts.onExit ?? (() => undefined));
  const build = extras.build ?? (await hostBuildInfo({}, dir));
  const h: Hosting = { dir, pkg, log, opts, extras, store, onExit, build };
  try {
    const base = await baseOf(h);
    const hosted = await hostPartsOf(h, base);
    // After every create and the store open: the migrations ran or a job's first query waits on them.
    hosted.start();
    return hostedOf(h, hosted, base);
  } catch (err) {
    await store?.close();
    throw err;
  }
};

// One extension in this process: api at /api/{id}/*, mcp at /mcp/{id}, the worker jobs, one store, no token check.
export const hostExtension = (dir: string, opts: HostOptions): Promise<HostedExtension> =>
  hostWith(dir, opts, {});
