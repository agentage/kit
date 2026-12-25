import { z } from 'zod';
import { RunFailure } from './run-failure.js';

const count = z.int().nonnegative();
const text = z.string().nullish();

const ToolDeltaSchema = z.object({
  index: count,
  id: text,
  function: z.object({ name: text, arguments: text }).nullish(),
});
const DeltaSchema = z.object({ content: text, tool_calls: z.array(ToolDeltaSchema).nullish() });
const UsageSchema = z
  .object({
    prompt_tokens: count,
    completion_tokens: count,
    prompt_tokens_details: z.object({ cached_tokens: count.nullish() }).nullish(),
  })
  .transform((usage): CallUsage => {
    const cachedIn = usage.prompt_tokens_details?.cached_tokens ?? undefined;
    return { tokensIn: usage.prompt_tokens, tokensOut: usage.completion_tokens, cachedIn };
  });
const ChunkSchema = z.object({
  error: z.unknown().optional(),
  choices: z.array(z.object({ delta: DeltaSchema.nullish() })).nullish(),
  usage: UsageSchema.nullish().catch(undefined),
});

export interface CallUsage {
  tokensIn: number;
  tokensOut: number;
  cachedIn?: number;
}

export interface ToolAsk {
  id: string;
  name: string;
  args: string;
}

export interface ChatAnswer {
  text: string;
  asks: Map<number, ToolAsk>;
  usage?: CallUsage;
}

const addAsk = (asks: ChatAnswer['asks'], delta: z.infer<typeof ToolDeltaSchema>): void => {
  const ask = asks.get(delta.index) ?? { id: '', name: '', args: '' };
  asks.set(delta.index, {
    id: delta.id || ask.id || `call_${delta.index}`,
    name: delta.function?.name || ask.name,
    args: ask.args + (delta.function?.arguments ?? ''),
  });
};

async function* readData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}

const addChunk = (answer: ChatAnswer, data: string, onText: (text: string) => void): void => {
  const { error, choices, usage } = ChunkSchema.parse(JSON.parse(data));
  if (error) throw new RunFailure('model', 'the model endpoint sent an error in its stream');
  if (usage) answer.usage = usage;
  const delta = choices?.[0]?.delta;
  delta?.tool_calls?.forEach((call) => addAsk(answer.asks, call));
  if (!delta?.content) return;
  answer.text += delta.content;
  onText(delta.content);
};

// Fills the answer as it comes, so its usage is known also when the stream breaks later.
export const readAnswer = async (
  body: ReadableStream<Uint8Array>,
  answer: ChatAnswer,
  onText: (text: string) => void
): Promise<void> => {
  const broken = new RunFailure('model', 'the stream of the model endpoint broke');
  try {
    for await (const data of readData(body)) {
      if (data === '[DONE]') return;
      if (data) addChunk(answer, data, onText);
    }
  } catch (err) {
    throw err instanceof RunFailure ? err : broken;
  }
  throw broken;
};
