import { DATA_ENV, LOCAL_DB_ENV } from '../host/data-env.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { type Env } from '../runtime/build-info.js';
import { systemGrantOf } from '../shared/declared.js';
import { SharedError } from '../shared/shared-error.js';
import { actorFromEnv, type ActorSource } from './run-as.js';

// A machine has one user, the signed-in one: runAs acts for that user only, with no token (the daemon
// adds the user to each database call). Signed out, there is no user to act for.
export const localActor =
  (user: string | undefined, scopes: string[]): ActorSource =>
  async () => ({
    admit: (sub) => {
      if (!user || sub !== user)
        throw new SharedError(
          'FORBIDDEN',
          'runAs: on a machine it acts only for the signed-in user'
        );
    },
    client: {
      grant: async (sub) =>
        user && sub === user ? { granted: true, scopes } : { granted: false, scopes: [] },
    },
    // No token: the call still passes the checks of the scope (verb in system.scopes, fn not ended).
    tokens: { token: async () => '' },
  });

// A child of the daemon (IPC, no data env): the local user; any other host: auth with the actor key.
export const hostActor = (env: Env, pkg: ExtensionPackage, issuer: string): ActorSource => {
  const child = process.send && !env[DATA_ENV.url] && !env[LOCAL_DB_ENV.dir];
  const scopes = systemGrantOf(pkg.agentage)?.scopes ?? [];
  return child
    ? localActor(env['AGENTAGE_USER_SUB'], scopes)
    : actorFromEnv(env, pkg.agentage.id, issuer);
};
