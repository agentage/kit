import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Log, SharedError } from '@agentage/extension/internal';

// The role names of one service's database (spec 8.1): owner {host}__{svc}, app __a, admin __x.
export type PgRoles = { owner: string; app: string; admin: string };
// The logins of one service's postgres database: app for calls, guard for control, owner for migrations,
// and admin for the admin door when the estate mounts its password.
export type PgLogin = {
  appUrl: string;
  controlUrl: string;
  ownerUrl: string;
  adminUrl?: string;
  roles: PgRoles;
};
export type PgLogins = (service: string) => Promise<PgLogin>;

export const GUARD_LOGIN = 'agentage_guard';

const secretOf = async (...path: string[]) => (await readFile(join(...path), 'utf8')).trim();

// The URL setters percent-encode the user and the password.
const withLogin = (owner: URL, user: string, password: string): string => {
  const url = new URL(owner);
  [url.username, url.password] = [user, password];
  return url.toString();
};

// The owner URL holds a password: its parse error (which carries the input) is never logged.
// A query or a fragment could set host, options or a role for every login built from it: refused.
const ownerOf = (text: string, service: string): URL => {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  const pg = url?.protocol === 'postgres:' || url?.protocol === 'postgresql:';
  if (url && pg && !url.search && !url.hash) return url;
  throw new Error(`owner/${service} is not a postgres URL with no query`);
};

// The estate mounts (data-keys.ts): owner/<service> the owner URL; app/<service> and guard the passwords;
// admin/<service> the password of the admin login, where the admin door is on.
export const fileLogins =
  (dir: string, log?: Log): PgLogins =>
  async (service) => {
    const owner = ownerOf(await secretOf(dir, 'owner', service), service);
    const user = decodeURIComponent(owner.username);
    // A missing or empty admin file keeps that door closed; it is no fault of the other logins. A file that
    // is there and cannot be read closes the door too, and its error goes to the log.
    const admin = await secretOf(dir, 'admin', service).catch((err: unknown) => {
      if ((err as { code?: unknown }).code !== 'ENOENT') {
        if (!log) throw err;
        log.error(err as Error, { store: 'data-postgres-logins' });
      }
      return '';
    });
    const [app, guard] = await Promise.all([secretOf(dir, 'app', service), secretOf(dir, 'guard')]);
    return {
      appUrl: withLogin(owner, `${user}__a`, app),
      controlUrl: withLogin(owner, GUARD_LOGIN, guard),
      ownerUrl: owner.toString(),
      ...(admin && { adminUrl: withLogin(owner, `${user}__x`, admin) }),
      roles: { owner: user, app: `${user}__a`, admin: `${user}__x` },
    };
  };

// A read login is kept this long, so a rotated password needs no restart; a failed read is kept 5 s.
export const LOGIN_TTL_MS = 5 * 60_000;
export const MISSING_TTL_MS = 5_000;
type Held = { at: number; failed: boolean; login: Promise<PgLogin> };
type CacheDeps = { logins: PgLogins; log: Log; changed: (service: string) => void };

const unavailable = () =>
  new SharedError('UNAVAILABLE', 'the postgres logins of this service cannot be read');

// The logins of each service; a changed one calls changed(service), so its pools are made again.
export const loginCache = ({ logins, log, changed }: CacheDeps, now = Date.now) => {
  const [held, known] = [new Map<string, Held>(), new Map<string, PgLogin>()];
  const keep = (service: string, login: PgLogin) => {
    const before = known.get(service);
    known.set(service, login);
    if (before && JSON.stringify(before) !== JSON.stringify(login)) changed(service);
    return login;
  };
  const read = (service: string): Promise<PgLogin> => {
    const fail = (err: unknown) => {
      Object.assign(entry, { at: now(), failed: true });
      log.error(err as Error, { store: 'data-postgres-logins' });
      throw unavailable();
    };
    const entry = { at: now(), failed: false } as Held;
    entry.login = logins(service).then((login) => keep(service, login), fail);
    held.set(service, entry);
    return entry.login;
  };
  const load = (service: string): Promise<PgLogin> => {
    const entry = held.get(service);
    const ttl = entry?.failed ? MISSING_TTL_MS : LOGIN_TTL_MS;
    return entry && now() - entry.at < ttl ? entry.login : read(service);
  };
  const forget = (service: string) => void held.delete(service);
  const of = (service: string) => known.get(service) as PgLogin;
  return { load, forget, of };
};
