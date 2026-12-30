// The kit modules the app host program (@agentage/apphost) builds on; not a public api.
export { agcidMiddleware } from '../agcid/scope.js';
export { type AgentFile } from '../agents/agent-file.js';
export { AGENT_LIMITS_MAX, MODEL_TIERS } from '../agents/agent-file.schema.js';
export { refuse, type AgentRefusal, type StartRefusal } from '../agents/agent-refusal.js';
export { createAgentRoutes } from '../agents/agent-routes.js';
export {
  type AgentRoutesDeps,
  type EngineState,
  type StartAsk,
  type StartedRun,
} from '../agents/agent-routes.types.js';
export { createAgentRuns } from '../agents/agent-runs.js';
export {
  type AgentRuns,
  type AgentRunsDeps,
  type RunEngine,
  type RunHistory,
} from '../agents/agent-runs.types.js';
export {
  noteOf,
  readsIn,
  runCursorOf,
  type RunNote,
  type RunNotes,
  type RunReads,
} from '../agents/agent-run-rows.js';
export {
  HostRunsSchema,
  RUN_TRIGGERS,
  type AgentRef,
  type StartRun,
} from '../agents/agent-run.schema.js';
export { type AgentRow } from '../agents/agent-row.schema.js';
export {
  type AgentRead,
  agentRowOf,
  agentsOf,
  findAgent,
  readAgents,
} from '../agents/package-agents.js';
export { download } from '../api/download.js';
export {
  currentActor,
  currentBearer,
  currentCaller,
  runAsActor,
  runAsCaller,
} from '../auth/caller-scope.js';
export { actorClient, type ActorClient, type Grant } from '../auth/actor-client.js';
export { actorTokens, RENEW_MS } from '../auth/actor-tokens.js';
export { ACTOR_ENV, actorFromEnv, runAsOf, type ActorSource, type RunAs } from '../auth/run-as.js';
export { createRevokedList, REVOKED_POLL_MS } from '../auth/revoked.js';
export { rank } from '../auth/token-check.js';
export { remoteKeys } from '../auth/verify-token.js';
export { type ApiContext } from '../api/routes.js';
export { ROOT_ROUTE_OWN } from '../api/root-routes.js';
export { fits, type Setting } from '../context/settings.js';
export {
  type AcceptBuild,
  type Answer,
  type CallerState,
  combineHost,
  type CombineInput,
  type HostInstallation,
} from '../discovery/combine.js';
export { AGENTS_HEADER } from '../discovery/discovery.js';
export { DiscoveryDocumentSchema } from '../discovery/discovery.schema.js';
export {
  ExposeSchema,
  HostDocumentSchema,
  type HostEntry,
  type Program,
} from '../discovery/host-document.schema.js';
export { SERVES_KINDS } from '../discovery/served.schema.js';
export { fail, ok } from '../envelope/envelope.js';
export { parse } from '../envelope/parse.js';
export { type AppRow, appRowIn, appStatic } from '../host/app-bundle.js';
export { isKnownPage } from '../manifest/app-pages.js';
export { childEnv, type LaunchSpec } from '../host/child-env.js';
export { clearOldLock, DATA_DIR_LOCKED, lockDataDir } from '../host/data-lock.js';
export { localOnly } from '../host/guard.js';
export { guardOf } from '../host/host-env.js';
export { HOST_MAIN } from '../host/host-main.js';
export { kitShellDir } from '../host/kit-shell.js';
export { serveHost } from '../host/serve-host.js';
export { createLog, type Log } from '../log/log.js';
export { LOCAL_ONLY, LocalOnlyError, localOnlyRefusal } from '../manifest/local-only.js';
export { type ExtensionPackage } from '../manifest/manifest.schema.js';
export { hasStore, hostParts, mountedIn, requiredIn, secretNames } from '../manifest/parts.js';
export {
  CommitSchema,
  DatabaseNameSchema,
  EXTENSION_ID_MAX,
  ExtensionIdSchema,
  PackageNameSchema,
  RESERVED_EXTENSION_IDS,
  SecretNameSchema,
  VersionSchema,
} from '../manifest/primitives.schema.js';
export {
  isSharedKey,
  parseDatabaseUse,
  parseQualifiedKey,
  qualify,
} from '../manifest/qualified-key.js';
export { readManifest } from '../manifest/read-manifest.js';
export {
  createGatewayHandler,
  type GatewayHandlerOptions,
  type GatewayListedTool,
} from '../mcp/gateway-handler.js';
export { MCP_PATH, mcpPathOf, sendWebAnswer } from '../mcp/mcp-app.js';
export { PROTOCOL_VERSIONS, type ProtocolVersion } from '../mcp/snapshot.js';
export {
  databaseFile,
  hasAuthorizer,
  hasLengthLimit,
  LENGTH_LIMIT,
  openDatabase,
  type OpenDatabaseInput,
} from '../database/open-database.js';
export { MIGRATION_MAX_BYTES, migrationsIn } from '../database/sqlite-migrate.js';
export { gitDir, ownerDatabaseDir } from '../database/database-path.js';
export { DAEMON_FILE_BYTES, daemonOpenInput, type DaemonTarget } from '../database/daemon-open.js';
export { type DatabaseHandle } from '../database/sqlite-database.js';
export {
  DB_MESSAGE,
  DbRequestSchema,
  type DbOutcome,
  type DbReply,
  type DbRequest,
} from '../database/broker-protocol.js';
export {
  DB_OPEN_ENV,
  DB_WORKER,
  type Executor,
  type ExecutorOf,
  inlineExecutor,
  processExecutor,
} from '../database/db-executor.js';
export {
  type DbCall,
  outcomeOf,
  REPLY_CAPS,
  REQUEST_CAPS,
  runCall,
  settled,
  sizeOf,
} from '../database/db-run.js';
export {
  CALLER_SETTING,
  type PgClient,
  type PgRoles,
  ownedTableSql,
  ownedTableStatements,
  ownTables,
  SUB,
  type TableAt,
} from '../database/pg-rule.js';
export {
  leadingText,
  type PgQuery,
  pgErrorOf,
  type PgResult,
  type PgRow,
  runStatement,
  serverChecked,
  transactionControl,
} from '../database/pg-statement.js';
export {
  ledgerSql,
  type MigrationFile,
  MIGRATION_SETTING,
  migrationRunSql,
  pendingOf,
  shaOf,
} from '../database/pg-ledger.js';
export { lockdownSql, SIGNALS, WRITERS } from '../database/pg-lockdown.js';
export { PARSERS, TEXT } from '../database/pg-parsers.js';
export {
  APP_ROLE,
  type InTransaction,
  OWNER_SETTING,
  ownedStore,
  type OwnedStore,
  type TransactionalStore,
} from '../store/owned-store.js';
export { SHARED_SETTINGS_ENV } from '../shared/child-shared.js';
export { WORK_DIR_ENV, WORK_ROOT } from '../work/work.js';
export {
  EGRESS_MAX,
  isEgressHost,
  WORK_SIZE_MB,
  type WorkerAsk,
} from '../manifest/worker-ask.schema.js';
export {
  databaseModes,
  databaseTypeOf,
  isForceDatabase,
  isGlobalDatabase,
  isSystemExtension,
  systemGrantOf,
  workerAskOf,
  qualifiedSecretNames,
} from '../shared/declared.js';
export {
  resolveShared,
  type DatabaseTarget,
  type ResolvedShared,
  type SharedBuckets,
} from '../shared/resolve-shared.js';
export { SharedError, type SharedErrorCode } from '../shared/shared-error.js';
export {
  decodeReply,
  decodeValue,
  encodeValue,
  type SqlValue,
} from '../database/value-encoding.js';
export { cloudDatabases, SERVICE_HEADER } from '../host/data-databases.js';
export {
  MIGRATE_KEY_ENV,
  migrateTargetOf,
  type MigrateTarget,
  postPostgresMigrations,
  postSqliteMigrations,
} from '../host/data-migrate.js';
export { migrateHost } from '../host/host-migrations.js';
export { parentDatabases } from '../host/ipc-databases.js';
export { sqlError } from '../shared/sql-error.js';
export { usedOwners, UsesError } from '../tool/types/uses-check.js';
export { type Database, type DatabaseMode, type DatabaseProvider } from '../shared/shared.types.js';
export { BODY_LIMIT, PUBLIC_CORS, resourceDocAt } from '../server/app.js';
export { errorHandler, notFound } from '../server/errors.js';
export { requestLine } from '../server/request-line.js';
export { closeNow, listen } from '../server/serve.js';
export { createHealthHandler } from '../health/health.js';
export { buildInfoFromEnv } from '../runtime/build-info.js';
export { DatabasesSchema, UsesSchema } from '../manifest/share.schema.js';
export { startOn, startTestServer, type TestServer } from '../testing/test-server.js';
export { KIT_VERSION } from '../tool/kit-version.js';
export { CLOCK_RATE_ENV, parseClockRate } from '../worker/clock.js';
export { jsonSchemaOf, schemaText } from '../schemas/json-schemas.js';
export { PART_CLIENT_LIMITS } from '../mcp-client/client-limits.js';
export { isObject, type PartFailureKind, type PartRpcError } from '../mcp-client/part-answer.js';
export {
  createPartClient,
  type PartClient,
  type PartClientOptions,
  type PartFailure,
  type PartResult,
  type PartTarget,
  partTargetAt,
} from '../mcp-client/part-client.js';
export { portOf, targetOf } from '../mcp-client/target-of.js';
