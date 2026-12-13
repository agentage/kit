import { accessOfSecurity, strongest, type Access } from './token-check.js';

type Operation = { security?: unknown; 'x-agentage-admin'?: unknown };
type Operations = Record<string, Operation | undefined>;

const PARAM = /^\{.+\}$/;

// As Express routes: without case, and one trailing slash ignored.
export const sameShape = (template: string, path: string): boolean => {
  const want = template.toLowerCase().split('/');
  const got = path
    .toLowerCase()
    .replace(/(.)\/$/, '$1')
    .split('/');
  return want.length === got.length && want.every((seg, i) => PARAM.test(seg) || seg === got[i]);
};

// Express runs a GET handler for a HEAD request, so a HEAD needs the access of its GET too.
export const methodsOf = (method: string): string[] => {
  const lower = method.toLowerCase();
  return lower === 'head' ? ['head', 'get'] : [lower];
};

type Doc = Record<string, unknown> | null | undefined;

const operationsAt = (doc: Doc, method: string, path: string): Operation[] => {
  const paths = (doc?.['paths'] ?? {}) as Record<string, Operations>;
  return Object.keys(paths)
    .filter((template) => sameShape(template, path))
    .flatMap((template) => methodsOf(method).flatMap((m) => paths[template]?.[m] ?? []));
};

const accessOf = (doc: Doc, op: Operation): Access =>
  accessOfSecurity(op.security ?? doc?.['security']);

// The strongest access any matching operation declares: Express may run another path's handler.
export const routeAccess = (doc: Doc, method: string, path: string): Access => {
  const operations = operationsAt(doc, method, path);
  if (operations.length === 0) return 'read';
  return strongest(operations.map((op) => accessOf(doc, op)));
};

// Plain admin may pass only when every matching operation is admin and none is admin: own.
export const routeWide = (doc: Doc, method: string, path: string): boolean => {
  const operations = operationsAt(doc, method, path);
  return (
    operations.length > 0 &&
    operations.every((op) => accessOf(doc, op) === 'admin' && op['x-agentage-admin'] !== 'own')
  );
};
