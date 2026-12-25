import { type ToolAsk } from './chat-stream.js';
import { type BoundTool, type RunSpec } from './runner.types.js';

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: object[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const questionOf = (input: RunSpec['input']): string =>
  typeof input.question === 'string' ? input.question : JSON.stringify(input);

export const messagesOf = ({ agent, history = [], input }: RunSpec): ChatMessage[] => [
  { role: 'system', content: agent.prompt },
  ...history.flatMap(({ question, answer }): ChatMessage[] => [
    { role: 'user', content: question },
    { role: 'assistant', content: answer },
  ]),
  { role: 'user', content: questionOf(input) },
];

export const askedMessage = (text: string, asks: ToolAsk[]): ChatMessage => ({
  role: 'assistant',
  content: text || null,
  tool_calls: asks.map(({ id, name, args }) => ({
    id,
    type: 'function',
    function: { name, arguments: args },
  })),
});

const NO_INPUT = { type: 'object', properties: {} };
const functionOf = ({ name, description, inputSchema = NO_INPUT }: BoundTool) => ({
  type: 'function',
  function: { name, description, parameters: inputSchema },
});

export const chatRequest = (
  { name, apiKey, baseUrl = '' }: RunSpec['model'],
  tools: BoundTool[],
  messages: ChatMessage[]
) => {
  // An endpoint can refuse an empty list of tools.
  const functions = tools.length > 0 ? { tools: tools.map(functionOf) } : {};
  const stream = { stream: true, stream_options: { include_usage: true } };
  return {
    url: `${baseUrl.replace(/\/+$/, '')}/chat/completions`,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(apiKey && { authorization: `Bearer ${apiKey}` }),
    },
    body: JSON.stringify({ model: name, messages, ...functions, ...stream }),
  };
};
