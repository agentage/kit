import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// The two logins of one service's postgres database: the app login of the calls, the guard of the control.
export type PgLogin = { appUrl: string; controlUrl: string };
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
const ownerOf = (text: string, service: string): URL => {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (url?.protocol === 'postgres:' || url?.protocol === 'postgresql:') return url;
  throw new Error(`owner/${service} is not a postgres URL`);
};

// The estate mounts (data-keys.ts): owner/<service> the owner URL; app/<service> and guard the passwords.
export const fileLogins =
  (dir: string): PgLogins =>
  async (service) => {
    const owner = ownerOf(await secretOf(dir, 'owner', service), service);
    const user = decodeURIComponent(owner.username);
    const [app, guard] = await Promise.all([secretOf(dir, 'app', service), secretOf(dir, 'guard')]);
    return {
      appUrl: withLogin(owner, `${user}__a`, app),
      controlUrl: withLogin(owner, GUARD_LOGIN, guard),
    };
  };
