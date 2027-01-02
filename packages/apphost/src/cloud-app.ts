import express, { type Express } from 'express';
import { agcidMiddleware, errorHandler, type Log, notFound } from '@agentage/extension/internal';
import { requestLine } from '@agentage/extension/internal';
import { accessGate } from './cloud-access.js';
import { agentRoutes } from './cloud-agent.js';
import { agentRunsRoute } from './cloud-agent-runs.js';
import { type Alias, aliasRoutes } from './cloud-alias.js';
import { authMirror } from './cloud-auth-mirror.js';
import { type CloudDiscovery } from './cloud-discovery.js';
import { closeWhileDraining } from './cloud-drain.js';
import { type CloudEnv } from './cloud-env.js';
import { type CloudAccess } from './cloud-installation.js';
import { HEAD, ownHostOnly, requestGuard } from './cloud-guards.js';
import { cloudHealth } from './cloud-health.js';
import { cloudPageRule } from './cloud-page.js';
import { partRoutes } from './cloud-parts.js';
import { recordRoutes } from './cloud-records.js';
import { type Remote, remoteApi } from './cloud-remote.js';
import { type Gateway, gatewayDocument, gatewayRoute } from './gateway/gateway-route.js';
import { hostHeaders } from './security-headers.js';
import { streamRoutes } from './cloud-streams.js';
import { type CloudSession } from './cloud-session.js';
import { SIGN_OUT_PATH } from './session.js';
import { HOST_DOC, ROUTER_DOC } from './route-of.js';
import { shellCoded } from './shell-coded.js';
import { type ShellEvents } from './shell-events.js';
import { createCodedCache } from './static-compress.js';
import { type Shell, shellFiles } from './shell-routes.js';

const NO_STORE = { 'Cache-Control': 'no-store' };

export interface CloudParts {
  env: CloudEnv;
  host: string;
  discovery: CloudDiscovery;
  session: CloudSession;
  events: ShellEvents;
  // Set only for a host with a `shell` key: / and /shell/* serve it.
  shell?: Shell | undefined;
  // The access key of installation.json: only that role gets the routes after the public ones.
  access?: CloudAccess | undefined;
  // The remote rows: /api/{id}/* of these ids goes to another host, and their tools are at /mcp.
  remote?: Remote | undefined;
  // The merged MCP endpoint; unset: no /mcp.
  gateway?: Gateway | undefined;
  // Other public addresses of an MCP part (the key `aliases`).
  aliases: readonly Alias[];
  log: Log;
  // The fetch of auth calls: the exchange, the sign-out, the metadata mirror.
  fetcher?: typeof fetch | undefined;
  draining(): boolean;
}

// The session answer on every host (the host contract reads it): no-store, no CORS header.
// Sign-out where the session can name it: a host with a sign-in service, or a shell.
// The feed only with a shell key; else it falls through to the site or a 404.
const shellRoutes = (app: Express, { env, session, events, shell }: CloudParts) => {
  app.get('/shell/session', async (req, res) => {
    res.set(NO_STORE).json(await session.answer(req));
  });
  if (shell || env.issuer) app.post(SIGN_OUT_PATH, session.signOut);
  if (!shell) return;
  // One feed per host: it says what changed for every user, never a session event.
  app.get('/shell/events', (req, res, next) => {
    // A HEAD has no body to stream: the headers, then the end.
    if (!res.locals[HEAD]) return void events.stream(req, res, next);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).end();
  });
};

// The cloud host, in the stub router's order: health, Host, documents, shell, streams, parts, site.
export const cloudApp = (parts: CloudParts): Express => {
  const app = express();
  app.disable('x-powered-by');
  const headers = hostHeaders(parts.env.own.startsWith('https:'));
  app.use(agcidMiddleware, headers, closeWhileDraining(parts.draining), requestGuard);
  app.get('/health', cloudHealth(parts.host, parts.env, parts.draining, parts.discovery.ready));
  // After /health, as in the kit: the probe reads it every few seconds. No ctx.exit on a host.
  app.use(requestLine(parts.log, () => undefined));
  app.use(ownHostOnly(parts.env.own, parts.env.local));
  app.get(HOST_DOC, (_req, res) => void res.set(NO_STORE).json(parts.discovery.current().document));
  // The program's own version and commit, also in the host document when the commit is known.
  const { version, commit } = parts.env.build;
  app.get(ROUTER_DOC, (_req, res) => void res.set(NO_STORE).json({ version, commit }));
  const records = { fetcher: parts.fetcher, bare: parts.env.exchangeAll };
  const { aliases, discovery } = parts;
  if (aliases.length) app.use(aliasRoutes(aliases, discovery, parts.fetcher));
  app.use(recordRoutes(parts.discovery, parts.env.own, records));
  app.use(authMirror(parts.env.issuer, { fetcher: parts.fetcher }));
  const { gateway, env } = parts;
  if (gateway) app.use(gatewayDocument(env.own, env.issuer, gateway));
  if (parts.access) app.use(accessGate(parts.access, parts.session));
  shellRoutes(app, parts);
  app.use(streamRoutes(parts.discovery, parts.session.swap));
  app.get('/agent/_runs', agentRunsRoute(discovery, parts.session, new URL(env.own).origin));
  app.use(agentRoutes(parts.discovery, parts.session));
  if (parts.remote) app.use(remoteApi(parts.remote, parts.session, parts.fetcher));
  if (gateway) app.use(gatewayRoute({ ...parts, own: env.own, gateway }));
  // One store of coded static text (the shell files, the app parts' files) for the host.
  const coded = createCodedCache();
  app.use(partRoutes(parts.discovery, parts.session, coded));
  if (parts.shell) {
    const files = shellCoded(parts.shell.dir, coded);
    shellFiles(app, parts.shell, cloudPageRule(parts.discovery), files);
  }
  app.use(notFound);
  app.use(errorHandler(parts.log));
  return app;
};
