#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { portFromEnv } from '../../runtime/build-info.js';
import { DEV_ACTOR_ENV, type DevActor } from './dev-actor.js';
import { createIssuer } from './dev-issuer-app.js';

// The actor routes when `up` gives the issuer the key of a granted worker and the grants file.
const actorOf = (env: NodeJS.ProcessEnv): DevActor | undefined => {
  const [ext, keyFile, grantsFile] = [
    env[DEV_ACTOR_ENV.ext],
    env[DEV_ACTOR_ENV.keyFile],
    env[DEV_ACTOR_ENV.grantsFile],
  ];
  if (!ext || !keyFile || !grantsFile) return undefined;
  return { ext, key: readFileSync(keyFile, 'utf8').trim(), grantsFile };
};

// The dev issuer of `up`: run from a part image, on the image's port so its HEALTHCHECK answers.
const port = portFromEnv(process.env);
createIssuer(undefined, undefined, actorOf(process.env)).listen(port, () =>
  process.stderr.write(`dev issuer on :${port}\n`)
);
