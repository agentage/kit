import { uuidv7 } from '../agcid/agcid.js';
import { requestScope } from '../agcid/current.js';
import { loadCreate } from '../manifest/entry.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { readManifest } from '../manifest/read-manifest.js';
import { localDatabases } from '../database/local-databases.js';
import { ownShared, type ResolvedShared } from '../shared/resolve-shared.js';
import { parseCommandArgs, usage, UsageError } from './args.js';
import { cliContext, type CommandRun } from './cli-context.js';
import { type CliContext, type CommandHandler } from './command.types.js';
import { createOut, type Write } from './out.js';

export interface RunCommandOptions {
  dir: string;
  command: string;
  argv: string[];
  stdout?: Write;
  stderr?: Write;
  // What the host knows: the PAT's user, a client for the extension's own parts, its data dir.
  user?: CommandRun['user'];
  client?: CommandRun['client'];
  dataDir?: string;
  // resolveShared's answer for this extension; left out, the own manifest's defaults.
  shared?: ResolvedShared;
  // The package folder of each used owner by id, for its databases and their migrations.
  owners?: Readonly<Record<string, string>>;
}

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

const writeOut: Write = (text) => void process.stdout.write(text);
const writeErr: Write = (text) => void process.stderr.write(text);

export const loadHandlers = async (dir: string, pkg: ExtensionPackage, ctx: CliContext) =>
  (await loadCreate<CliContext>(dir, pkg, 'cli'))(ctx) as Record<string, CommandHandler>;

// The run's databases open on first use and close when the command ends.
const contextOf = (o: RunCommandOptions, pkg: ExtensionPackage, run: CommandRun) => {
  const shared = o.shared ?? ownShared(pkg.agentage);
  const owners = { ...o.owners, [pkg.agentage.id]: o.dir };
  const dbs = localDatabases({ dataDir: o.dataDir, owners, targets: shared.databases });
  const { user, client, dataDir } = o;
  const ctx = cliContext(pkg, { ...run, user, client, dataDir, shared, databases: dbs.provider });
  return { ctx, dbs };
};

const execute = async (
  o: RunCommandOptions,
  pkg: ExtensionPackage,
  stdout: Write,
  stderr: Write
) => {
  const spec = pkg.agentage.commands?.find((command) => command.name === o.command);
  if (!spec) throw new UsageError(`${pkg.agentage.id} has no command ${o.command}`);
  const parsed = parseCommandArgs(spec, o.argv);
  if (parsed.help) return (stdout(`${usage(spec)}\n`), EXIT_OK);
  const out = createOut({ json: parsed.json, stdout, stderr });
  const { ctx, dbs } = contextOf(o, pkg, { command: o.command, args: parsed.args, out, stderr });
  try {
    // One agcid per command run: every log line and kit fetch of the run carries it.
    const result = await requestScope.run({ agcid: uuidv7() }, () => handle(o, pkg, ctx));
    return out.exitCode ?? (typeof result === 'number' ? result : EXIT_OK);
  } finally {
    await dbs.close();
  }
};

const handle = async (o: RunCommandOptions, pkg: ExtensionPackage, ctx: CliContext) => {
  const handler = (await loadHandlers(o.dir, pkg, ctx))[o.command];
  if (typeof handler !== 'function')
    throw new Error(`the cli entry has no handler for ${o.command}`);
  return handler();
};

// Exit codes: 0 ok, 2 usage, 1 failure (a throw, a missing handler, an invalid manifest).
export const runCommand = async (o: RunCommandOptions): Promise<number> => {
  const stdout = o.stdout ?? writeOut;
  const stderr = o.stderr ?? writeErr;
  try {
    return await execute(o, await readManifest(o.dir), stdout, stderr);
  } catch (err) {
    stderr(`${(err as Error).message}\n`);
    return err instanceof UsageError ? EXIT_USAGE : EXIT_FAILED;
  }
};
