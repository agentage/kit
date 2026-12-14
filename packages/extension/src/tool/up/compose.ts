import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { hasStore, imageParts, mountedIn, usesGitFolder } from '../../manifest/parts.js';
import { type ImagePartKind } from '../../manifest/primitives.schema.js';
import { DATA_VOLUME } from '../container-recipe.js';
import { ACTOR_SECRET, type ActorFiles, issuerActor, partActor } from './actor-files.js';
import { DB_OWNER, dbDependsOn, dbEnv, dbOwnerService, dbVolumes } from './db-volume.js';
import { workEnv, workTmpfs } from './work-folder.js';
import { DEV_AUDIENCE, DEV_ISSUER, UP_ISSUER } from './dev-issuer-app.js';
import { GATEWAY_PORT, ISSUER_PORT, PART_PORT, TRAEFIK_COMMAND, TRAEFIK_IMAGE } from './gateway.js';

export const STORE_IMAGE = 'postgres:18-alpine';
// The estate's image (its src/store.ts); the host mounts the URL at /run/secrets/store-url the same way.
export const CLICKHOUSE_IMAGE =
  'clickhouse/clickhouse-server:26.8@sha256:d426d2f612e1e189c90f9a3f8dcd85a03c6851273833817a296bb327e63aa7a7';
export const STORE_URL_SECRET = 'store-url';
const STORE_URL_FILE = `/run/secrets/${STORE_URL_SECRET}`;
const RECORD_TARGET = '/run/agentage/agentage-extension.json';
const ISSUER_ENTRY = 'node_modules/@agentage/extension/dist/tool/up/dev-issuer.js';

interface ComposeInput {
  pkg: ExtensionPackage;
  // The compose project, one per working copy (project.ts).
  project: string;
  tags: Record<string, string>;
  recordFile: string;
  gatewayFile: string;
  // The package's seeds/: local runs only, so they reach the migrate job as a mount.
  seedsDir?: string;
  // Declared secret name to the local file holding its value; absent when none is declared.
  secretFiles?: Record<string, string>;
  // The actor key and grants of a manifest with a system grant (actor-files.ts).
  actor?: ActorFiles;
}

// A local-only credential: the store has no published port, only the parts' network reaches it.
const STORE_PASSWORD = 'agentage-local';

const storeUrl = (id: string): string => `postgres://${id}:${STORE_PASSWORD}@store:5432/${id}`;

// ClickHouse names its user and database with underscores; the id may hold a hyphen.
const chName = (id: string): string => id.replaceAll('-', '_');
export const clickhouseUrl = (id: string): string =>
  `http://${chName(id)}:${STORE_PASSWORD}@store:8123/${chName(id)}`;

// A part that serves reads a store: postgres by URL in the env, clickhouse by the URL file (G1, G2).
export const runsStore = (pkg: ExtensionPackage) =>
  hasStore(pkg, 'postgres') || hasStore(pkg, 'clickhouse');
const servesStore = (pkg: ExtensionPackage, part: ImagePartKind) => runsStore(pkg) && part !== 'ui';
// The git folder (a git store, or ctx.dataDir of a git database): the parts share it on one volume;
// each keeps its own lock in /tmp (no lock across containers: docs/tool.md).
const sharesGitFolder = (pkg: ExtensionPackage) => usesGitFolder(pkg) && !runsStore(pkg);
const gitPart = (pkg: ExtensionPackage, part: ImagePartKind | 'migrate') =>
  sharesGitFolder(pkg) && part !== 'ui' && part !== 'migrate';

// Only the ui under `up` names the dev issuer: its CSP then lets the harness ask it for a token.
const partEnv = (pkg: ExtensionPackage, part: ImagePartKind | 'migrate') => ({
  AGENTAGE_ORIGIN: `http://localhost:${GATEWAY_PORT}`,
  AGENTAGE_ISSUER: UP_ISSUER,
  AGENTAGE_AUDIENCE: DEV_AUDIENCE,
  AGENTAGE_RECORD_FILE: RECORD_TARGET,
  ...(hasStore(pkg, 'postgres') && part !== 'ui'
    ? { AGENTAGE_STORE_URL: storeUrl(pkg.agentage.id) }
    : {}),
  ...(hasStore(pkg, 'clickhouse') && part !== 'ui' && part !== 'migrate'
    ? { AGENTAGE_STORE_URL_FILE: STORE_URL_FILE }
    : {}),
  ...(gitPart(pkg, part) ? { AGENTAGE_RUN_DIR: '/tmp' } : {}),
  ...(part === 'ui' ? { AGENTAGE_DEV_ISSUER: DEV_ISSUER } : {}),
  ...(process.env['AGENTAGE_CORE_URL']
    ? { AGENTAGE_CORE_URL: process.env['AGENTAGE_CORE_URL'] }
    : {}),
});

const QUICK_CHECK = { interval: '2s', timeout: '3s', retries: 30 };

const clickhouseService = (id: string) => ({
  image: CLICKHOUSE_IMAGE,
  environment: {
    CLICKHOUSE_USER: chName(id),
    CLICKHOUSE_PASSWORD: STORE_PASSWORD,
    CLICKHOUSE_DB: chName(id),
  },
  volumes: ['store:/var/lib/clickhouse'],
  healthcheck: {
    test: [
      'CMD-SHELL',
      `clickhouse-client --user ${chName(id)} --password ${STORE_PASSWORD} -q 'SELECT 1'`,
    ],
    ...QUICK_CHECK,
  },
});

const storeService = (id: string) => ({
  image: STORE_IMAGE,
  environment: { POSTGRES_USER: id, POSTGRES_PASSWORD: STORE_PASSWORD, POSTGRES_DB: id },
  volumes: ['store:/var/lib/postgresql'],
  healthcheck: { test: ['CMD-SHELL', `pg_isready -U ${id} -d ${id}`], ...QUICK_CHECK },
});

const HEALTHY = { condition: 'service_healthy' };

// api and mcp read the issuer's keys and revoked list before they serve.
const dependsOn = (pkg: ExtensionPackage, part: ImagePartKind) => ({
  ...(servesStore(pkg, part) ? { store: HEALTHY } : {}),
  ...(part === 'api' || part === 'mcp' ? { issuer: HEALTHY } : {}),
});

const withSecrets = (names: string[]) => (names.length ? { secrets: names } : {});

const partService = (input: ComposeInput, part: ImagePartKind) => {
  const actor = partActor(input.pkg, part, input.actor);
  const declared = mountedIn(input.pkg, part, Object.keys(input.secretFiles ?? {}));
  return {
    image: input.tags[part],
    environment: {
      ...partEnv(input.pkg, part),
      ...dbEnv(input.pkg, imageParts(input.pkg), part),
      ...actor.env,
      ...workEnv(input.pkg, part),
    },
    volumes: [
      `${input.recordFile}:${RECORD_TARGET}:ro`,
      ...(gitPart(input.pkg, part) ? [`store:${DATA_VOLUME}`] : []),
      ...dbVolumes(input.pkg, part),
    ],
    ...workTmpfs(input.pkg, part),
    ...withSecrets([...declared, ...actor.secrets]),
    depends_on: { ...dependsOn(input.pkg, part), ...dbDependsOn(input.pkg, part) },
  };
};

const secretsOf = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([name, file]) => [name, { file }]));

const fixedServices = (input: ComposeInput, anyImage: string) => ({
  gateway: {
    image: TRAEFIK_IMAGE,
    command: TRAEFIK_COMMAND,
    ports: [`127.0.0.1:${GATEWAY_PORT}:80`],
    volumes: [`${input.gatewayFile}:/etc/traefik/dynamic.yml:ro`],
    healthcheck: { test: ['CMD', 'wget', '-qO-', 'http://127.0.0.1:8082/ping'], ...QUICK_CHECK },
  },
  issuer: {
    image: anyImage,
    command: ['node', ISSUER_ENTRY],
    ports: [`127.0.0.1:${ISSUER_PORT}:${PART_PORT}`],
    ...issuerActor(input.pkg, input.actor),
    healthcheck: { start_period: '15s', start_interval: '1s' }, // the image's test, each second
    init: true, // node as PID 1 ignores SIGTERM: without it every stop waits 10 s
  },
});

const migrateService = (input: ComposeInput) => ({
  image: input.tags['api'],
  command: ['node', 'dist/store/migrate.js'],
  environment: partEnv(input.pkg, 'migrate'),
  ...(input.seedsDir ? { volumes: [`${input.seedsDir}:/app/seeds:ro`] } : {}),
  depends_on: { store: HEALTHY },
  profiles: ['jobs'],
  restart: 'no',
});

// One compose file: gateway, dev issuer, the store and its migrate job, one service per part.
export const composeFile = (input: ComposeInput) => {
  const parts = imageParts(input.pkg);
  const services: Record<string, unknown> = {};
  for (const part of parts) services[part] = partService(input, part);
  Object.assign(services, fixedServices(input, input.tags[parts[0] ?? 'api'] ?? ''));
  if (hasStore(input.pkg, 'postgres')) {
    services['store'] = storeService(input.pkg.agentage.id);
    if (input.tags['api']) services['migrate'] = migrateService(input);
  }
  if (hasStore(input.pkg, 'clickhouse'))
    services['store'] = clickhouseService(input.pkg.agentage.id);
  const owner = dbOwnerService(input.pkg, parts, input.tags);
  if (owner) services[DB_OWNER] = owner;
  const volumes = {
    ...(runsStore(input.pkg) || sharesGitFolder(input.pkg) ? { store: {} } : {}),
    ...(owner && { db: {} }),
  };
  const files = {
    ...input.secretFiles,
    ...(input.actor && { [ACTOR_SECRET]: input.actor.keyFile }),
  };
  const secrets = Object.keys(files).length ? { secrets: secretsOf(files) } : {};
  return { name: input.project, services, volumes, ...secrets };
};
