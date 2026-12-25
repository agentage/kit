import { type CloudRequest } from './cloud-credentials.js';

// A row's `serviceIngest`: api paths (below /api/{id}) that take a service token as sent.
export type ServiceIngest = Record<string, string[]>;

const JWT = /^[\w-]+\.([\w-]+)\.[\w-]+$/;

export type Claims = {
  sub?: unknown;
  jti?: unknown;
  exp?: unknown;
  scope?: unknown;
  via?: unknown;
  act?: unknown;
};

export const claimsOf = (token: string): Claims => {
  try {
    const payload = JWT.exec(token.replace(/^aga_/, ''))?.[1] ?? '';
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? claims : {};
  } catch {
    return {};
  }
};

// Unverified on purpose: the extension verifies signature and scope, as with the exchange off.
export const serviceTokenOf = (
  req: CloudRequest,
  id: string,
  ingest: ServiceIngest
): string | undefined => {
  const paths = Object.hasOwn(ingest, id) ? ingest[id] : undefined;
  if (req.method !== 'POST' || !paths?.some((path) => req.path === `/api/${id}${path}`)) return;
  const token = /^bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  const { sub, jti } = claimsOf(token ?? '');
  const service = typeof sub === 'string' && sub.startsWith('svc_');
  return token && service && !String(jti).startsWith('xt_') ? token : undefined;
};
