import { readdir } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import semver from 'semver';
import { checkCli } from '../command/check-cli.js';
import { messageOf } from '../log/log.js';
import { PackageSchema, type ExtensionPackage } from '../manifest/manifest.schema.js';
import { appOf, entryOf, normalizeParts } from '../manifest/parts.js';
import { type ImagePartKind } from '../manifest/primitives.schema.js';
import { formatIssues, readJsonIfExists } from '../manifest/read-manifest.js';
import { runCommand, type Run } from './exec.js';
import { problemLines, warningLines } from './format.js';
import { componentsProblems } from './rules/app-deps.js';
import { data } from './rules/data.js';
import { exportedPartCode } from './rules/folders.js';
import { sealing } from './rules/sealing.js';
import { store } from './rules/store.js';
import { surface } from './rules/surface.js';
import { KIT_FLOOR, KIT_VERSION, olderKitMinor } from './kit-version.js';
import { assertBuilt, exists } from './stage.js';

export interface CheckOptions {
  run?: Run;
  // build never skips the store rule: without docker it is a problem, not a skip.
  requireDocker?: boolean;
  rules?: readonly CheckRule[];
}

export type CheckInput = CheckOptions & { dir: string; pkg: ExtensionPackage; run: Run };

// warning: reported, never a reason to refuse.
export type Finding = { file?: string; line?: number; problem: string; warning?: true };

export type CheckProblem = Finding & { rule: string };

// One conformance rule (extension-kit section 7): what it finds, or why it did not run.
export interface CheckRule {
  name: string;
  run(input: CheckInput): Promise<Finding[] | { skipped: string }>;
}

export interface CheckReport {
  id: string;
  version: string;
  conforms: boolean;
  rules: string[];
  problems: CheckProblem[];
  // Only when a rule warned (an older kit minor the host still runs).
  warnings?: CheckProblem[];
  skipped: Record<string, string>;
}

const RECIPE = /^(?:dockerfile|containerfile)(?:\..+)?$|^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i;

export const NOT_BUILT = 'is missing: build the package first (npm run build)';

const NO_PACKAGE = 'is missing: run it in an extension package folder';
const NOT_EXTENSION = 'has no agentage key: not an extension';

const manifest: CheckRule = {
  name: 'manifest',
  run: async ({ dir }) => {
    const value = await readJsonIfExists(join(dir, 'package.json'));
    if (value === undefined) return [{ file: 'package.json', problem: NO_PACKAGE }];
    if (!(value instanceof Object) || !('agentage' in value))
      return [{ file: 'package.json', problem: NOT_EXTENSION }];
    const issues = PackageSchema.safeParse(value).error?.issues ?? [];
    const recipes = (await readdir(dir)).filter((file) => RECIPE.test(file)).sort();
    const recipe = 'is not allowed: the kit writes every image recipe';
    return [
      ...issues.map((issue) => ({ problem: formatIssues([issue]) })),
      ...recipes.map((file) => ({ file, problem: recipe })),
    ];
  },
};

type Part = ImagePartKind | 'cli';

const exportProblem = async (dir: string, pkg: ExtensionPackage, part: Part) => {
  const href = pathToFileURL(join(dir, entryOf(pkg, part))).href;
  const mod = (await import(href).catch((err: unknown) => {
    throw new Error(`part ${part} fails at import: ${messageOf(err)}`);
  })) as object;
  const others = Object.keys(mod).filter((name) => name !== 'create');
  if (typeof (mod as { create?: unknown }).create !== 'function')
    return `part ${part} does not export create${'create' in mod ? ' as a function' : ''}`;
  if (others.length > 0) return `part ${part} exports ${others.join(', ')} beside create`;
  const cli = part === 'cli' ? await checkCli(dir) : null;
  return cli && `cli part: ${cli}`;
};

const partProblem = async ({ dir, pkg }: CheckInput, part: Part): Promise<string | null> => {
  if (part !== 'cli') await assertBuilt(dir, pkg, part);
  else if (!(await exists(join(dir, entryOf(pkg, part)))))
    return `${normalize(entryOf(pkg, part))} not found: run npm run build first (it writes the cli part)`;
  return part === 'ui' ? null : exportProblem(dir, pkg, part);
};

const APP_BUILT = 'dist/app/index.js not found: run npm run build first (it writes the app part)';

const appProblem = async ({ dir, pkg }: CheckInput): Promise<Finding[]> => {
  if (!appOf(pkg)) return [];
  const built = (await exists(join(dir, 'dist/app/index.js'))) ? [] : [{ problem: APP_BUILT }];
  return [...built, ...componentsProblems(pkg)];
};

// Every part built and exporting only create; cli handlers = commands; exports hold no part code.
const entries: CheckRule = {
  name: 'entries',
  run: async (input) => {
    if (!(await exists(join(input.dir, 'dist')))) return [{ file: 'dist', problem: NOT_BUILT }];
    const parts = Object.keys(normalizeParts(input.pkg.agentage.parts).code) as Part[];
    const found = parts.map((part) => partProblem(input, part).catch(messageOf));
    const problems = (await Promise.all(found)).flatMap((problem) =>
      problem ? [{ problem }] : []
    );
    return [...problems, ...(await appProblem(input)), ...exportedPartCode(input.pkg)];
  },
};

const MAJORS = { express: '^5', zod: '^4', '@modelcontextprotocol/server': '^2' };
const KIT = '@agentage/extension';

const specProblem = (name: string, spec: string, needed: string): string[] => {
  if (!spec.trim() || !semver.validRange(spec))
    return [`${name} ${spec || '""'} needs a version range`];
  return semver.subset(spec, needed) ? [] : [`${name} ${spec}, needs ${needed}`];
};

// D8: an older minor from the floor up still runs (a warning); below it or above the kit, refused.
const kitRange = (range: string): Finding[] => {
  if (semver.satisfies(KIT_VERSION, range)) return [];
  const older = olderKitMinor(range);
  if (!older) return [{ problem: `kit ${KIT_VERSION} is outside engines.agentage ${range}` }];
  const problem = `engines.agentage ${range} is kit ${older}: kit ${KIT_VERSION} runs it (floor ${KIT_FLOOR}), update the extension`;
  return [{ problem, warning: true }];
};

const stack: CheckRule = {
  name: 'stack',
  run: async ({ pkg }) => {
    const deps = (pkg as { dependencies?: Record<string, string> }).dependencies ?? {};
    const range = pkg.engines.agentage;
    const found = Object.entries({ ...MAJORS, [KIT]: range }).flatMap(([name, needed]) => {
      const spec = deps[name];
      // This repo's CI installs the packed kit into a probe clone as a file: tarball.
      if (spec === undefined || (name === KIT && spec.startsWith('file:'))) return [];
      return specProblem(name, spec, needed);
    });
    if ('@modelcontextprotocol/sdk' in deps)
      found.push('@modelcontextprotocol/sdk is MCP SDK 1: use @modelcontextprotocol/server ^2');
    return [...found.map((problem) => ({ problem })), ...kitRange(range)];
  },
};

// The closed list of extension-kit section 7, in its order; build runs it before any image.
export const RULES: readonly CheckRule[] = [
  manifest,
  entries,
  surface,
  stack,
  store,
  sealing,
  data,
];

// A thrown message names its file relative to the package, as every problem line does.
const runRule = (rule: CheckRule, input: CheckInput) =>
  rule.run(input).catch((err) => [{ problem: messageOf(err).replace(`${input.dir}/`, '') }]);

const split = (found: CheckProblem[]) => {
  const warnings = found.flatMap(({ warning, ...rest }) => (warning ? [rest] : []));
  const problems = found.filter((finding) => !finding.warning);
  return { problems, warned: warnings.length > 0 ? { warnings } : {} };
};

export const check = async (at: string, options: CheckOptions = {}): Promise<CheckReport> => {
  const { rules = RULES, run = runCommand } = options;
  const dir = resolve(at);
  const read = readJsonIfExists(join(dir, 'package.json')).catch(() => ({}));
  const pkg = ((await read) ?? {}) as ExtensionPackage;
  const found: CheckProblem[] = [];
  const skipped: Record<string, string> = {};
  for (const rule of rules) {
    const result = await runRule(rule, { ...options, dir, pkg, run });
    if ('skipped' in result) skipped[rule.name] = result.skipped;
    else found.push(...result.map((finding) => ({ rule: rule.name, ...finding })));
    if (rule.name === 'manifest' && found.length > 0) break;
  }
  const { problems, warned } = split(found);
  const names = rules.map((rule) => rule.name);
  const conforms = problems.length === 0;
  const { agentage, version } = pkg;
  return { id: agentage?.id, version, conforms, rules: names, problems, ...warned, skipped };
};

// What build runs after the compile and before any image: any problem stops everything.
export const assertConforms = async (
  dir: string,
  options: CheckOptions = {}
): Promise<string[]> => {
  const report = await check(dir, { ...options, requireDocker: true });
  const lines = problemLines(report).map((line) => `check failed: ${line}`);
  if (!report.conforms) throw new Error(lines.join('\n'));
  return warningLines(report);
};
