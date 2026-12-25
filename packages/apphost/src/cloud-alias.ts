import { type Request, type RequestHandler, type Response } from 'express';
import { fail } from '@agentage/extension/internal';
import { type CloudDiscovery } from './cloud-discovery.js';
import { type CloudEnv } from './cloud-env.js';
import { type CloudInstallation } from './cloud-installation.js';
import { OPEN, publicEntries, resourceOf, ROOT_RESOURCE } from './cloud-records.js';
import { bearerAt } from './cloud-swap.js';

export type Alias = NonNullable<CloudInstallation['aliases']>[number];

const READ_MS = 3_000;

// A throw refuses the start: with its own origin as an alias, every request would come through it.
export const aliasesOf = (
  { aliases = [] }: Pick<CloudInstallation, 'aliases'>,
  env: Pick<CloudEnv, 'own' | 'installationFile'>
): readonly Alias[] => {
  const own = new URL(env.own).host;
  if (aliases.some(({ origin }) => new URL(origin).host === own))
    throw new Error(`${env.installationFile}: aliases: an origin is this host`);
  return aliases;
};

// The header only picks a configured alias; no URL is made from it.
const cameBy = (req: Request, { origin }: Alias) =>
  String(req.headers['x-forwarded-host']).toLowerCase() === new URL(origin).host;

const isUnder = (path: string, to: string) => path === to || path.startsWith(`${to}/`);

// At writeHead, so one place names the alias in a refusal of the router and in one of the part.
const challengeWith = (res: Response, challenge: string) => {
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  res.writeHead = ((status: number, ...rest: unknown[]) => {
    if (status !== 401) return writeHead(status, ...rest);
    res.setHeader('www-authenticate', challenge);
    const named = (arg: unknown) => {
      if (!Array.isArray(arg))
        return typeof arg === 'object' ? { ...arg, 'www-authenticate': challenge } : arg;
      // A flat list: a name at each even place, its value after it.
      const isOld = (i: number) => String(arg[i - (i % 2)]).toLowerCase() === 'www-authenticate';
      return [...arg.filter((_, i) => !isOld(i)), 'www-authenticate', challenge];
    };
    return writeHead(status, ...rest.map(named));
  }) as typeof res.writeHead;
};

type Discovery = Pick<CloudDiscovery, 'current' | 'servedBy'>;

// The document of the target part with the alias as the resource; never the one of the host's own path.
const documentOf = async (discovery: Discovery, alias: Alias, fetcher: typeof fetch) => {
  const id = alias.to.slice('/mcp/'.length);
  if (!publicEntries(discovery).some((e) => e.id === id)) throw fail('NOT_FOUND', 'Not found');
  const at = `${ROOT_RESOURCE}${alias.to}`;
  const document = await resourceOf(discovery.servedBy(id)[0], READ_MS, fetcher, at);
  if (document === null) throw fail('NOT_FOUND', 'Not found');
  if (!document) throw fail('UNAVAILABLE', `${id} gave no resource document`, { retryAfter: 5 });
  return { ...document, resource: `${alias.origin}${alias.path}` };
};

// A request the edge passed on from an old address: that address is the OAuth resource (RFC 9728).
export const aliasRoutes =
  (
    aliases: readonly Alias[],
    discovery: Discovery,
    fetcher: typeof fetch = fetch
  ): RequestHandler =>
  async (req, res, next) => {
    const from = aliases.filter((alias) => cameBy(req, alias));
    const asked = from.find(({ path }) => req.path === `${ROOT_RESOURCE}${path}`);
    if (asked && req.method === 'GET')
      return void res.set(OPEN).json(await documentOf(discovery, asked, fetcher));
    const target = from.find(({ to }) => isUnder(req.path, to));
    if (target) challengeWith(res, bearerAt(target.origin, target.path));
    next();
  };
