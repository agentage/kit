import { createSign } from 'node:crypto';

export interface GithubAppOptions {
  appId: string;
  // The PEM private key of the App.
  privateKey: string;
  fetch?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
}

export interface GithubRequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
}

export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    readonly githubMessage: string
  ) {
    super(`GitHub ${status}: ${githubMessage}`);
    this.name = 'GithubApiError';
  }
}

export interface GithubApp {
  appJwt(): string;
  installationToken(installationId: number | string): Promise<string>;
  request<T = unknown>(
    as: number | string | 'app',
    method: string,
    path: string,
    options?: GithubRequestOptions
  ): Promise<T>;
}

const SKEW_MS = 60_000;
const API_VERSION = '2022-11-28';

const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

const messageOf = (text: string): string => {
  try {
    const { message } = JSON.parse(text) as { message?: unknown };
    return typeof message === 'string' ? message : 'request failed';
  } catch {
    return 'request failed';
  }
};

export const createGithubApp = (options: GithubAppOptions): GithubApp => {
  const { appId, privateKey, baseUrl = 'https://api.github.com', now = Date.now } = options;
  const send = (...args: Parameters<typeof fetch>) => (options.fetch ?? fetch)(...args);
  const tokens = new Map<string, { token: string; until: number }>();
  const flights = new Map<string, Promise<string>>();

  const appJwt = (): string => {
    const t = Math.floor(now() / 1000);
    const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: t - 60, exp: t + 540, iss: appId })}`;
    const signature = createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url');
    return `${body}.${signature}`;
  };

  const call = async <T>(
    bearer: string,
    method: string,
    path: string,
    { body, query, headers }: GithubRequestOptions = {}
  ): Promise<T> => {
    const url = new URL(`${baseUrl}${path}`);
    for (const [k, v] of Object.entries(query ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v));
    const res = await send(url, {
      method: method.toUpperCase(),
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': API_VERSION,
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
        authorization: `Bearer ${bearer}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new GithubApiError(res.status, messageOf(text));
    return (text ? JSON.parse(text) : undefined) as T;
  };

  const mint = async (id: string): Promise<string> => {
    const answer = await call<{ token: string; expires_at: string }>(
      appJwt(),
      'POST',
      `/app/installations/${id}/access_tokens`
    );
    tokens.set(id, { token: answer.token, until: Date.parse(answer.expires_at) - SKEW_MS });
    return answer.token;
  };

  const installationToken = (installationId: number | string): Promise<string> => {
    const id = String(installationId);
    const cached = tokens.get(id);
    if (cached && now() < cached.until) return Promise.resolve(cached.token);
    const running = flights.get(id);
    if (running) return running;
    const flight = mint(id).finally(() => flights.delete(id));
    flights.set(id, flight);
    return flight;
  };

  const request: GithubApp['request'] = async (as, method, path, opts) => {
    if (as === 'app') return call(appJwt(), method, path, opts);
    try {
      return await call(await installationToken(as), method, path, opts);
    } catch (error) {
      // A revoked token is minted anew on the next call.
      if (error instanceof GithubApiError && error.status === 401) tokens.delete(String(as));
      throw error;
    }
  };

  return { appJwt, installationToken, request };
};
