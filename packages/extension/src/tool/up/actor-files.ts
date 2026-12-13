import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ACTOR_ENV } from '../../auth/run-as.js';
import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { type ImagePartKind } from '../../manifest/primitives.schema.js';
import { systemGrantOf } from '../../shared/declared.js';
import { exists } from '../stage.js';
import { DEV_ACTOR_ENV, newActorKey } from './dev-actor.js';
import { LOCAL_DIR } from './local-record.js';

// ctx.runAs on `up`: one actor key (made once, so a container left running keeps it) and a grants file.
export const ACTOR_SECRET = 'actor-key';
export const GRANTS_FILE = `${LOCAL_DIR}/actor/grants.json`;
const ISSUER_KEY = '/run/actor-key';
const ISSUER_DIR = '/run/actor';

export interface ActorFiles {
  keyFile: string;
  grantsDir: string;
}

const readable = async (path: string, value: string) =>
  writeFile(path, value, { mode: 0o644 }).then(() => chmod(path, 0o644));

// Every user gets the scopes of the manifest grant ("*"); a user entry wins, [] removes the grant.
export const writeActorFiles = async (
  dir: string,
  pkg: ExtensionPackage,
  secretFiles: Record<string, string> | undefined
): Promise<ActorFiles | undefined> => {
  const grant = systemGrantOf(pkg.agentage);
  if (!grant) return undefined;
  if (secretFiles?.[ACTOR_SECRET])
    throw new Error(
      `up stopped: the declared secret ${ACTOR_SECRET} would be replaced by the actor key: rename it`
    );
  await mkdir(join(dir, LOCAL_DIR, 'secrets'), { recursive: true, mode: 0o700 });
  const keyFile = join(dir, LOCAL_DIR, 'secrets', ACTOR_SECRET);
  if (!(await exists(keyFile))) await readable(keyFile, newActorKey());
  const grantsDir = join(dir, LOCAL_DIR, 'actor');
  await mkdir(grantsDir, { recursive: true, mode: 0o755 });
  const grants = join(dir, GRANTS_FILE);
  if (!(await exists(grants)))
    await readable(grants, `${JSON.stringify({ '*': grant.scopes }, null, 2)}\n`);
  return { keyFile, grantsDir };
};

// The issuer reads the key and the grants folder (a folder: an editor that replaces the file is seen).
export const issuerActor = (pkg: ExtensionPackage, files: ActorFiles | undefined) =>
  files
    ? {
        environment: {
          [DEV_ACTOR_ENV.ext]: pkg.agentage.id,
          [DEV_ACTOR_ENV.keyFile]: ISSUER_KEY,
          [DEV_ACTOR_ENV.grantsFile]: `${ISSUER_DIR}/grants.json`,
        },
        volumes: [`${files.keyFile}:${ISSUER_KEY}:ro`, `${files.grantsDir}:${ISSUER_DIR}:ro`],
      }
    : {};

// A granted part mounts the key as a secret and finds it by its env, as in the cloud.
export const partActor = (
  pkg: ExtensionPackage,
  part: ImagePartKind,
  files: ActorFiles | undefined
) =>
  files && systemGrantOf(pkg.agentage)?.parts.some((granted) => granted === part)
    ? { env: { [ACTOR_ENV.keyFile]: `/run/secrets/${ACTOR_SECRET}` }, secrets: [ACTOR_SECRET] }
    : { env: {}, secrets: [] };
