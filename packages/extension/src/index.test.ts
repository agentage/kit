import { describe, expect, it } from 'vitest';
import * as agents from './agents/index.js';
import * as contracts from './contracts/index.js';
import * as core from './core-client/index.js';
import * as host from './host/index.js';
import * as kit from './index.js';
import * as logs from './logs/index.js';
import * as tool from './tool/index.js';

// Sealing: an author gets the envelope and test helpers, never the server, port or record.
describe('public surface', () => {
  it('the kit exports what an author writes against', () => {
    expect(Object.keys(kit).sort()).toEqual([
      'DiscoveryDocumentSchema',
      'ERROR_STATUS',
      'ErrorEnvelopeSchema',
      'EventSchema',
      'GithubApiError',
      'OkEnvelopeSchema',
      'PageQuerySchema',
      'SharedError',
      'clickhouseOf',
      'createClickhouseStore',
      'createEventsClient',
      'createGithubApp',
      'createTestContext',
      'download',
      'fail',
      'isClickhouseOutage',
      'isSharedError',
      'ok',
      'pageOf',
      'parse',
      'parseLine',
      'reply',
      'siteFromDir',
      'startTestMcp',
      'startTestServer',
      'tokenIdOf',
      'tokenSourcesOf',
      'toolResult',
      'verifySignature',
      'versionPage',
      'workPath',
    ]);
  });

  it('the tool exports what the cli and the build call', () => {
    expect(Object.keys(tool).sort()).toEqual([
      'APP_EXTERNALS',
      'ENV_TYPES_FILE',
      'KIT_VERSION',
      'LOCAL_ONLY',
      'LocalOnlyError',
      'PROTOCOL_VERSIONS',
      'PackageSchema',
      'SERVED_KINDS',
      'SHARED_OWNER',
      'STORE_KINDS',
      'SharedError',
      'UsesError',
      'appBuilder',
      'build',
      'buildApp',
      'buildLines',
      'canonical',
      'capabilities',
      'check',
      'checkCli',
      'checkLines',
      'databaseFile',
      'down',
      'hasAuthorizer',
      'imageParts',
      'localDatabases',
      'localOnlyRefusal',
      'mcpSnapshot',
      'openDatabase',
      'ownShared',
      'parseDatabaseUse',
      'parseQualifiedKey',
      'qualify',
      'readManifest',
      'resolveShared',
      'runCommand',
      'token',
      'types',
      'up',
      'validateManifest',
      'writeContracts',
    ]);
  });

  it('the contracts export the wire schemas clients read', () => {
    expect(Object.keys(contracts).sort()).toEqual([
      'AGCID_HEADER',
      'AgentRowSchema',
      'CallerAnswerSchema',
      'CloudDiscoveryDocumentSchema',
      'DAEMON_PROTOCOL',
      'DAEMON_SERVICE',
      'DaemonExtensionRowSchema',
      'DaemonExtensionSchema',
      'DaemonFileSchema',
      'DaemonHealthSchema',
      'DaemonReloadSchema',
      'DaemonSealSchema',
      'DaemonStateSchema',
      'DiscoveryDocumentSchema',
      'ERROR_CODES',
      'EXTENSION_ID_MAX',
      'ErrorEnvelopeSchema',
      'ExtensionRecordSchema',
      'HealthSchema',
      'HostDocumentSchema',
      'OkEnvelopeSchema',
      'RESERVED_EXTENSION_IDS',
      'SITE_DISCOVERY_PATH',
      'SiteDiscoverySchema',
      'callerPath',
      'combineHost',
      'entryOfDocument',
      'isAgcid',
    ]);
  });

  it('the host subpath: one package on one app and the combine; the daemon is @agentage/apphost', () => {
    expect(Object.keys(host).sort()).toEqual([
      'capabilities',
      'combineHost',
      'declaredPages',
      'hostExtension',
      'isDeclaredPage',
      'isKnownPage',
      'localOnly',
    ]);
  });

  it('the agents subpath: the runner library, its event schema and the fake engine', () => {
    expect(Object.keys(agents).sort()).toEqual([
      'AGENT_ENGINES',
      'AGENT_ENGINE_ENV',
      'RUNNER_ERRORS',
      'RUN_ID',
      'RunEventSchema',
      'RunnerError',
      'UsageSchema',
      'agentToolNames',
      'createDirectEngine',
      'createFakeEngine',
      'createMemoryRunStore',
      'createRunner',
      'engineFromEnv',
      'isFinalEvent',
      'newRunId',
      'nextStatus',
      'recordOf',
      'sourcesOf',
      'summaryOf',
    ]);
  });

  it('the core subpath exports the one client of the core', () => {
    expect(Object.keys(core).sort()).toEqual([
      'CORE_URL_ENV',
      'DEFAULT_TIMEOUT_MS',
      'MAX_PAGES',
      'coreAsCaller',
      'coreUrlOf',
      'createCoreClient',
    ]);
  });

  it('the logs subpath exports the event line', () => {
    expect(Object.keys(logs).sort()).toEqual([
      'EventSchema',
      'KINDS',
      'LEVELS',
      'USER_TYPES',
      'createEventsClient',
      'createLogger',
      'parseLine',
    ]);
  });
});
