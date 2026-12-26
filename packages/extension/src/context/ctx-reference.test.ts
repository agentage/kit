import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type ApiContext } from '../api/routes.js';
import { type CliContext } from '../command/command.types.js';
import { type McpContext } from '../mcp/tools.js';
import { type SharedErrorCode } from '../shared/shared-error.js';
import { type WorkerContext } from '../worker/worker.types.js';
import { type PartContext } from './context.js';

const PAGE = readFileSync(join(import.meta.dirname, '../../../../docs/ctx.md'), 'utf8');

type Only<T extends PartContext> = Record<Exclude<keyof T, keyof PartContext>, true>;

// The compiler refuses a missing and an extra name, so these lists are the types.
const SERVER: Record<keyof PartContext, true> = {
  extension: true,
  settings: true,
  secrets: true,
  setting: true,
  secret: true,
  db: true,
  log: true,
  span: true,
  auth: true,
  runAs: true,
  grantFor: true,
  store: true,
  dataDir: true,
  platform: true,
  health: true,
  exit: true,
  egress: true,
  work: true,
};
const API: Only<ApiContext> = {
  route: true,
  rootRoute: true,
  wellKnown: true,
  files: true,
  agents: true,
};
const MCP: Only<McpContext> = {
  tool: true,
  connector: true,
  connectorInfo: true,
  instructions: true,
};
const WORKER: Only<WorkerContext> = { schedule: true, agents: true };
const CLI: Record<keyof CliContext, true> = {
  extension: true,
  settings: true,
  secrets: true,
  setting: true,
  secret: true,
  db: true,
  log: true,
  span: true,
  args: true,
  out: true,
  user: true,
  client: true,
  dir: true,
};
const CODES: Record<SharedErrorCode, true> = {
  UNDECLARED: true,
  NO_VALUE: true,
  INVALID: true,
  UNAVAILABLE: true,
  NO_AUTHORIZER: true,
  BAD_NAME: true,
  BAD_SQL: true,
  NOT_ALLOWED: true,
  READ_ONLY: true,
  TIMEOUT: true,
  TOO_LARGE: true,
  NO_TRANSACTION: true,
  BUSY: true,
  QUOTA: true,
  NO_CALLER: true,
  UNAUTHORIZED: true,
  FORBIDDEN: true,
  LOCAL_ADMIN: true,
  CONSENT_NEEDED: true,
  RATE_LIMITED: true,
};

const partsOf = (member: string): string => {
  const own = [
    [SERVER, 'server'],
    [API, '`api`'],
    [MCP, '`mcp`'],
    [WORKER, '`worker`'],
    [CLI, '`cli`'],
  ] as const;
  return own.flatMap(([members, part]) => (member in members ? [part] : [])).join(', ');
};

describe('docs/ctx.md', () => {
  it('lists each member of the ctx types with its parts', () => {
    const rows = [...PAGE.matchAll(/^\| `ctx\.(\w+)[^`]*` +\| ([^|]+?) +\|/gm)];
    const documented = Object.fromEntries(rows.map(([, name, parts]) => [name, parts]));
    const members = Object.keys({ ...SERVER, ...API, ...MCP, ...WORKER, ...CLI });
    expect(documented).toEqual(Object.fromEntries(members.map((m) => [m, partsOf(m)])));
    expect(rows).toHaveLength(members.length);
  });

  it('lists each SharedError code once', () => {
    const codes = [...PAGE.matchAll(/^\| `([A-Z_]+)` +\|/gm)].map(([, code]) => code);
    expect(codes.toSorted()).toEqual(Object.keys(CODES).toSorted());
  });
});
