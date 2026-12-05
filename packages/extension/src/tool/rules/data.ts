import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type CheckInput, type CheckRule, type Finding } from '../check.js';
import { SQL_RULES } from './data-sql.js';
import { statements, tokenize } from './sql-tokens.js';

type Dialect = 'postgres' | 'sqlite';

const sqlIn = async (dir: string, at: string): Promise<string[]> => {
  const entries = await readdir(join(dir, at), { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && e.name.endsWith('.sql')).map((e) => `${at}/${e.name}`);
};

// migrations/*.sql run on postgres; migrations/sqlite/<name>/*.sql on a SQLite database.
const migrationFiles = async (dir: string): Promise<Array<[string, Dialect]>> => {
  const names = await readdir(join(dir, 'migrations/sqlite')).catch(() => []);
  const lists = await Promise.all(names.map((name) => sqlIn(dir, `migrations/sqlite/${name}`)));
  const own = await sqlIn(dir, 'migrations');
  return [
    ...own.map((f): [string, Dialect] => [f, 'postgres']),
    ...lists.flat().map((f): [string, Dialect] => [f, 'sqlite']),
  ];
};

export const sqlFindings = (file: string, sql: string, dialect: Dialect): Finding[] =>
  statements(tokenize(sql)).flatMap((statement) =>
    SQL_RULES.filter((rule) => rule.dialect === 'both' || rule.dialect === dialect).flatMap(
      (rule) => {
        const hit = rule.at(statement);
        const warning = rule.warning ? { warning: true as const } : {};
        return hit
          ? [{ file, line: hit.line, problem: `${rule.id}: ${rule.message}`, ...warning }]
          : [];
      }
    )
  );

const globalWrite = ({ pkg }: CheckInput): Finding[] =>
  Object.entries(pkg.agentage?.databases ?? {})
    .filter(([, entry]) => entry.global === true && entry.share === 'write')
    .map(([name]) => ({
      file: 'package.json',
      problem: `data-global-write: database ${name} is global with share write: each extension that uses it can write data that all users see`,
      warning: true as const,
    }));

// An early warning from the text of the migrations; the runtime checks of the data service are the boundary.
export const data: CheckRule = {
  name: 'data',
  run: async (input) => {
    const files = await migrationFiles(input.dir);
    const read = files.map(async ([file, dialect]) =>
      sqlFindings(file, await readFile(join(input.dir, file), 'utf8'), dialect)
    );
    return [...globalWrite(input), ...(await Promise.all(read)).flat()];
  },
};
