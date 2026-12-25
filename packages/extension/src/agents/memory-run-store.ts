import { type RunEvent } from './run-event.schema.js';
import { recordOf, summaryOf } from './run-record.js';
import { RunnerError } from './runner-error.js';
import { type RunQuery, type RunStore } from './runner.types.js';

const encode = (run: string): string => Buffer.from(run).toString('base64url');

export const createMemoryRunStore = (): RunStore => {
  const runs = new Map<string, RunEvent[]>();

  const list = async ({ agent, cursor, limit }: RunQuery) => {
    const ids = [...runs.keys()].reverse();
    const at = cursor === undefined ? -1 : ids.findIndex((run) => encode(run) === cursor);
    if (cursor !== undefined && at < 0) throw new RunnerError('cursor-invalid', 'Invalid cursor');
    const rows = ids.slice(at + 1).flatMap((run) => {
      const record = recordOf(runs.get(run) ?? []);
      return record && (!agent || record.agent === agent) ? [summaryOf(record)] : [];
    });
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return { runs: page, ...(last && { nextCursor: encode(last.run) }) };
  };

  return {
    append: async (run, event) => void runs.set(run, [...(runs.get(run) ?? []), event]),
    read: async (run) => recordOf(runs.get(run) ?? []),
    list,
  };
};
