import { type EngineEvent, type Usage } from '@agentage/extension/agents';
import { type CopilotFailure } from './copilot-failure.js';
import { type CopilotEvent } from './copilot-sdk.types.js';

export interface CopilotState {
  usage: Usage;
  // The start time of each open tool call.
  calls: Record<string, number>;
  // The text of the last turn: the answer when the run ends.
  output: string;
  error?: CopilotFailure;
}

type Step = [CopilotState, EngineEvent[]];

export const COPILOT_START: CopilotState = {
  usage: { turns: 0, toolCalls: 0, toolErrors: 0, tokensIn: 0, tokensOut: 0, credits: 0 },
  calls: {},
  output: '',
};

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);

const add = (state: CopilotState, more: Partial<Usage>): CopilotState => {
  const usage = { ...state.usage };
  for (const key of Object.keys(more) as (keyof Usage)[]) usage[key] += more[key] ?? 0;
  return { ...state, usage };
};
const counted = (state: CopilotState): Step => [state, [{ type: 'usage', ...state.usage }]];

const STEPS: Record<string, (state: CopilotState, event: CopilotEvent) => Step> = {
  'assistant.turn_start': (state) =>
    counted(add({ ...state, output: '', error: undefined }, { turns: 1 })),
  'assistant.usage': (state, { data }) => {
    const billed = data.copilotUsage as { totalNanoAiu?: number } | undefined;
    const tokens = { tokensIn: numberOf(data.inputTokens), tokensOut: numberOf(data.outputTokens) };
    return counted(add(state, { ...tokens, credits: numberOf(billed?.totalNanoAiu) / 1e9 }));
  },
  'assistant.message_delta': (state, { data }) => [
    state,
    [{ type: 'message.delta', text: textOf(data.deltaContent) }],
  ],
  'assistant.message': (state, { data }) => {
    const text = textOf(data.content);
    return [{ ...state, output: state.output + text }, text ? [{ type: 'message', text }] : []];
  },
  'tool.execution_start': (state, { data, timestamp }) => {
    const call = textOf(data.toolCallId);
    const tool = textOf(data.mcpToolName ?? data.toolName);
    const calls = { ...state.calls, [call]: Date.parse(timestamp) };
    const args = data.arguments ?? {};
    return [
      add({ ...state, calls }, { toolCalls: 1 }),
      [{ type: 'tool.started', call, tool, args }],
    ];
  },
  'tool.execution_complete': (state, { data, timestamp }) => {
    const call = textOf(data.toolCallId);
    const end = Date.parse(timestamp);
    const ms = Math.max(0, end - (state.calls[call] ?? end));
    const ok = data.success === true;
    return [add(state, { toolErrors: ok ? 0 : 1 }), [{ type: 'tool.completed', call, ok, ms }]];
  },
  'session.error': (state, { data }) => [
    { ...state, error: { text: textOf(data.message), facts: data } },
    [],
  ],
};

// Pure: the time of a tool call comes from the events.
export const mapCopilotEvent = (state: CopilotState, event: CopilotEvent): Step =>
  STEPS[event.type]?.(state, event) ?? [state, []];
