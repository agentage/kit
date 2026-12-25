import { createRequire } from 'node:module';
import { join } from 'node:path';
import { RunnerError } from '@agentage/extension/agents';
import { type CopilotSdk } from './copilot-sdk.types.js';

const PACKAGE: string = '@microsoft/copilot-sdk';
const MISSING = ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'];

export type LoadSdk = () => Promise<CopilotSdk>;

const sdkMissing = (where = '') =>
  new RunnerError('engine-unknown', `no Copilot SDK: npm install ${PACKAGE}@2.0.16${where}`);

// Of import and of require; a missing dependency of the SDK names another package here.
const NOT_FOUND = ['package', 'module'].map((kind) => `Cannot find ${kind} '${PACKAGE}'`);
const isMissing = (err: unknown): boolean => {
  const { code = '', message = '' } = err as NodeJS.ErrnoException;
  return MISSING.includes(code) && NOT_FOUND.some((text) => message.includes(text));
};

const installed: LoadSdk = () => import(PACKAGE) as Promise<CopilotSdk>;

export const loadSdk = async (load: LoadSdk = installed): Promise<CopilotSdk> => {
  try {
    return await load();
  } catch (err) {
    throw isMissing(err) ? sdkMissing() : err;
  }
};

// The package beside the app host, then the one in <config>/agents/sdk: a global cli has no other place.
export const hostSdk = (configDir: string, first: LoadSdk = installed): LoadSdk => {
  const dir = join(configDir, 'agents', 'sdk');
  const own: LoadSdk = async () => createRequire(join(dir, 'package.json'))(PACKAGE) as CopilotSdk;
  return async () => {
    for (const load of [first, own])
      try {
        return await load();
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    throw sdkMissing(` --prefix "${dir}"`);
  };
};
