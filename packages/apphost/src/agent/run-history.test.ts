import { expect, it } from 'vitest';
import { HISTORY_CHARS, HISTORY_TURNS, lastTurns, questionOf } from './run-history.js';

const turn = (question: string, chars = 1) => ({ question, answer: 'a'.repeat(chars) });
const asked = (turns: ReturnType<typeof turn>[]) => turns.map(({ question }) => question);

it('keeps the last turns, oldest first', () => {
  const turns = Array.from({ length: HISTORY_TURNS + 2 }, (_, at) => turn(`q${at}`));
  expect(asked(lastTurns(turns))).toEqual(['q2', 'q3', 'q4', 'q5', 'q6', 'q7']);
  expect(lastTurns([])).toEqual([]);
});

it('drops the oldest turns over the budget, with no gap', () => {
  expect(asked(lastTurns([turn('q0'), turn('q1', 5_000), turn('q2', 5_000)]))).toEqual(['q2']);
  const full = [turn('q0'), turn('q1', HISTORY_CHARS / 2 - 2), turn('q2', HISTORY_CHARS / 2 - 2)];
  expect(asked(lastTurns(full))).toEqual(['q1', 'q2']);
});

it('cuts a newest turn that is over the budget alone', () => {
  const [kept, ...rest] = lastTurns([turn('q'.repeat(9_000), 9_000)]);
  expect(rest).toEqual([]);
  expect(kept?.question).toMatch(/^q+ \[cut\]$/);
  expect(kept?.answer).toMatch(/^a+ \[cut\]$/);
  expect(`${kept?.question}${kept?.answer}`).toHaveLength(HISTORY_CHARS);
});

it('the question of an input with no question is its JSON', () => {
  expect([questionOf({ question: 'hi' }), questionOf({ a: 1 })]).toEqual(['hi', '{"a":1}']);
});
