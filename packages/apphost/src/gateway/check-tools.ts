import { type GatewayListedTool } from '@agentage/extension/internal';
import { GATEWAY_LIMITS } from './limits.js';
import { isObject } from './part-answer.js';

export interface CheckedTools {
  tools: GatewayListedTool[];
  rejected: { name?: string; reason: 'malformed' | 'foreign_name' | 'long_name' | 'duplicate' }[];
}

const isTool = (value: unknown): value is GatewayListedTool =>
  isObject(value) && typeof value['name'] === 'string';

// Of the list of one part: the tools with a good name, each object as the part sent it.
export const checkTools = (id: string, listed: readonly unknown[]): CheckedTools => {
  const names = new Set<string>();
  const reasonOf = (name: string) => {
    if (!name.startsWith(`${id}_`)) return 'foreign_name';
    if (name.length > GATEWAY_LIMITS.nameChars) return 'long_name';
    return names.has(name) ? 'duplicate' : undefined;
  };
  const checked: CheckedTools = { tools: [], rejected: [] };
  for (const tool of listed) {
    if (!isTool(tool)) {
      checked.rejected.push({ reason: 'malformed' });
      continue;
    }
    const { name } = tool;
    const reason = reasonOf(name);
    if (reason) checked.rejected.push({ name, reason });
    else checked.tools.push(tool);
    names.add(name);
  }
  return checked;
};
