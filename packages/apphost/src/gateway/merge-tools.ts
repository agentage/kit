import { GATEWAY_LIMITS } from './limits.js';

// A tool as its part listed it: every other field passes unchanged.
export interface GatewayTool {
  name: string;
  [field: string]: unknown;
}

// tools: the answer of the part's own tools/list, not checked yet.
export interface PartTools {
  id: string;
  tools: unknown;
}

export type RejectReason = 'malformed' | 'foreign_name' | 'long_name' | 'duplicate';

export interface RejectedTool {
  id: string;
  name?: string;
  reason: RejectReason;
}

// The listed tool name to the extension that owns it.
export type ToolOwners = ReadonlyMap<string, string>;

export interface MergedTools {
  tools: GatewayTool[];
  owners: ToolOwners;
  rejected: RejectedTool[];
}

const isTool = (value: unknown): value is GatewayTool =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { name?: unknown }).name === 'string';

const reasonOf = (id: string, name: string, owners: ToolOwners): RejectReason | undefined => {
  if (!name.startsWith(`${id}_`)) return 'foreign_name';
  if (name.length > GATEWAY_LIMITS.nameChars) return 'long_name';
  return owners.has(name) ? 'duplicate' : undefined;
};

// Code units, not localeCompare: the order must not depend on the locale of the host.
const byId = (a: PartTools, b: PartTools): number => Number(a.id > b.id) - Number(a.id < b.id);

export const mergeTools = (parts: readonly PartTools[]): MergedTools => {
  const tools: GatewayTool[] = [];
  const owners = new Map<string, string>();
  const rejected: RejectedTool[] = [];
  const add = (id: string, tool: unknown): void => {
    if (!isTool(tool)) return void rejected.push({ id, reason: 'malformed' });
    const reason = reasonOf(id, tool.name, owners);
    if (reason) return void rejected.push({ id, name: tool.name, reason });
    owners.set(tool.name, id);
    tools.push(tool);
  };
  for (const part of [...parts].sort(byId)) {
    // A list that is no array counts as one malformed tool.
    const listed: unknown[] = Array.isArray(part.tools) ? part.tools : [undefined];
    for (const tool of listed) add(part.id, tool);
  }
  return { tools, owners, rejected };
};
