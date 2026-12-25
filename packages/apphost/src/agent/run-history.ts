import { type RunRecord, type RunSpec, type RunStore, type Turn } from '@agentage/extension/agents';
import { runFiles, TurnSchema } from './run-store.disk.js';

export const HISTORY_TURNS = 6;
export const HISTORY_CHARS = 8_000;
const QUESTION_CHARS = 2_000;
const CUT = ' [cut]';

// The text that a run asks its model.
export const questionOf = (input: RunSpec['input']): string =>
  typeof input.question === 'string' ? input.question : JSON.stringify(input);

const cutTo = (text: string, max: number): string =>
  text.length > max ? text.slice(0, max - CUT.length).toWellFormed() + CUT : text;

// The newest turn is what a follow-up is about, so it is cut and never dropped.
const cutTurn = (turn: Turn): Turn => {
  const question = cutTo(turn.question, QUESTION_CHARS);
  return { question, answer: cutTo(turn.answer, HISTORY_CHARS - question.length) };
};

// Oldest first, in and out.
export const lastTurns = (turns: Turn[]): Turn[] => {
  const kept: Turn[] = [];
  let room = HISTORY_CHARS;
  for (const turn of turns.slice(-HISTORY_TURNS).toReversed()) {
    const next = kept.length > 0 ? turn : cutTurn(turn);
    room -= next.question.length + next.answer.length;
    if (room < 0) break;
    kept.unshift(next);
  }
  return kept;
};

export interface Conversation {
  session?: string | null;
  // As a record names it: <extension>/<agent>.
  agent: string;
  provider: RunSpec['model']['provider'];
}

// The turns of a session, from the files of the runs under <dir>/runs.
export const createRunHistory = (dir: string, store: Pick<RunStore, 'read'>) => {
  const files = runFiles(dir);

  const recordsOf = async (session: string) => {
    const found: Array<RunRecord & { question: string }> = [];
    // One at a time: a long history must not use up the file handles.
    for (const run of await files.ids()) {
      const turn = TurnSchema.safeParse(await files.readTurn(run)).data;
      const record = turn?.session === session ? await store.read(run) : undefined;
      if (turn && record) found.push({ ...record, question: turn.question });
    }
    return found.toSorted((a, b) => a.startedAt.localeCompare(b.startedAt));
  };

  // The same provider only: a text for a model on this machine must not go to another one later.
  const turnsOf = async ({ session, agent, provider }: Conversation): Promise<Turn[]> => {
    const records = session ? await recordsOf(session) : [];
    const turns = records.flatMap(({ question, output, ...of }) => {
      const own = of.agent === agent && of.model.provider === provider;
      const answered = of.status === 'completed' && typeof output === 'string';
      return own && answered && question && output ? [{ question, answer: output }] : [];
    });
    return lastTurns(turns);
  };

  const keep = async (run: string, session: Conversation['session'], question: string) => {
    if (session) await files.writeTurn(run, { session, question });
  };

  return { turnsOf, keep };
};
