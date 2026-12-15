import { workerAskOf, type Agentage } from '../shared/declared.js';

export interface Egress {
  // HTTPS_PROXY and https_proxy for a child process env; {} with no proxy or on a part that is not an own worker.
  env(): Record<string, string>;
}

const NO_ENV: Record<string, string> = Object.freeze({});

// The proxy URL may hold credentials: it goes into a child env as it is and is never logged.
export const egressOf = (proxy: string | undefined): Egress => {
  const url = proxy?.trim();
  return Object.freeze({
    env: () => (url ? { HTTPS_PROXY: url, https_proxy: url } : { ...NO_ENV }),
  });
};

// The proxy is given only to the worker part of an extension that asks for own: true; any other part gets {}.
export const egressFor = (agentage: Agentage, part: string, proxy: string | undefined): Egress =>
  egressOf(part === 'worker' && workerAskOf(agentage) ? proxy : undefined);

export const proxyFromEnv = (env: NodeJS.ProcessEnv): string | undefined =>
  env['HTTPS_PROXY'] || env['https_proxy'] || undefined;
