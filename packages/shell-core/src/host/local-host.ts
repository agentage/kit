import { checkApiPath, type HostAdapter } from '@agentage/app';

// K9: on the machine an app holds every verb of its own extension.
export const localScopes = (id: string): string[] => [`${id}:read`, `${id}:write`, `${id}:admin`];

// Bound to one app: the caller's id is ignored and the path checked, so no app reaches another.
// A 401 waits for the shell's session read, so a signed-out user sees the sign-in screen first.
export const boundRequest =
  (id: string, fetchImpl: typeof fetch, expired: () => Promise<void>): HostAdapter['request'] =>
  async (_appId, path, init) => {
    checkApiPath(path);
    const headers = new Headers(init.headers);
    headers.set('X-Agentage-App', id);
    const res = await fetchImpl(`/api/${id}${path}`, { ...init, headers });
    if (res.status === 401) await expired();
    return res;
  };
