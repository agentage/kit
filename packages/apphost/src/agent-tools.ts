import {
  createPartClient,
  partTargetAt,
  type PartResult,
  isObject,
} from '@agentage/extension/internal';
import { PROGRAM_VERSION } from './program-version.js';

export interface AgentToolsDeps {
  // The daemon's own origin: a call takes the same /mcp/{id} path as every other client.
  origin: () => string;
  // Lets the part client send a bearer; the proxy drops it before the child.
  hostToken: string;
}

export interface AgentTools {
  call(tool: string, args: unknown): Promise<unknown>;
  learn(id: string): Promise<void>;
  argsOf(tool: string, input: Record<string, unknown>): Record<string, unknown>;
}

type ToolResult = Record<string, unknown>;

const textOf = ({ content }: ToolResult): string =>
  (Array.isArray(content) ? content : [])
    .flatMap((part) => (isObject(part) && typeof part['text'] === 'string' ? [part['text']] : []))
    .join('\n');

const resultOf = (tool: string, answer: PartResult<ToolResult>): unknown => {
  if (!answer.ok)
    throw new Error(
      answer.kind === 'rpc_error' ? answer.error.message : `${tool} gave no answer: ${answer.kind}`
    );
  const text = textOf(answer.value);
  if (answer.value['isError'] === true) throw new Error(text || `${tool} failed`);
  return text || answer.value['structuredContent'];
};

// The name of the one required property, when it is a string.
const soleString = (schema: unknown): string | undefined => {
  if (!isObject(schema) || !Array.isArray(schema['required'])) return undefined;
  const [name, ...more] = schema['required'] as unknown[];
  if (typeof name !== 'string' || more.length > 0 || !isObject(schema['properties']))
    return undefined;
  const property = schema['properties'][name];
  return isObject(property) && property['type'] === 'string' ? name : undefined;
};

export const createAgentTools = ({ origin, hostToken }: AgentToolsDeps): AgentTools => {
  const client = createPartClient({ version: PROGRAM_VERSION });
  const schemas = new Map<string, unknown>();
  return {
    // A tool is {id}_{name}, and an id has no "_".
    call: async (tool, args) => {
      const [id = ''] = tool.split('_', 1);
      const given = isObject(args) ? args : {};
      const target = partTargetAt(id, origin());
      return resultOf(tool, await client.callTool(target, hostToken, tool, given));
    },
    learn: async (id) => {
      const listed = await client.listTools(partTargetAt(id, origin()), hostToken);
      for (const tool of listed.ok ? listed.value : [])
        if (isObject(tool)) schemas.set(String(tool['name']), tool['inputSchema']);
    },
    argsOf: (tool, input) => {
      const name = soleString(schemas.get(tool));
      const { question } = input;
      return name && typeof question === 'string' ? { [name]: question } : input;
    },
  };
};
