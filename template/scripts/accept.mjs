// Acceptance of the extension in the current folder: it walks the flow of a user with the cli.
// It prints one PASS or FAIL line for each step and exits 0 only when every step passed.
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.AGENTAGE_DAEMON_PORT || '4299';
const TMP = fs.mkdtempSync(join(tmpdir(), 'accept-'));
const CONFIG = join(TMP, 'config');
const ENV = { ...process.env, AGENTAGE_CONFIG_DIR: CONFIG, AGENTAGE_DAEMON_PORT: PORT };
const BIN = process.env.AGENTAGE_BIN || join(process.cwd(), 'node_modules', '.bin', 'agentage');
let started = false;
let blocked = '';
let failed = false;
let running;

// A .js bin can lack the execute bit, so node runs it.
function command(args) {
  const real = fs.existsSync(BIN) ? fs.realpathSync(BIN) : BIN;
  return /\.[cm]?js$/.test(real) ? [process.execPath, [real, ...args]] : [BIN, args];
}

const finished = (child, seconds) =>
  new Promise((resolve) => {
    child.on('error', (error) => resolve({ error: error.message }));
    child.on('exit', (code, sig) => resolve({ code, error: sig && `no end in ${seconds} s` }));
  });

// The output goes to files: a daemon that keeps a pipe open would block the timeout.
async function cli(args, seconds = 120, env = ENV) {
  const files = [join(TMP, 'out'), join(TMP, 'err')];
  const fds = files.map((file) => fs.openSync(file, 'w'));
  const stdio = ['ignore', ...fds];
  const options = { env, stdio, timeout: seconds * 1000, killSignal: 'SIGKILL' };
  running = spawn(...command(args), options);
  const end = await finished(running, seconds);
  fds.forEach((fd) => fs.closeSync(fd));
  const [out, err] = files.map((file) => fs.readFileSync(file, 'utf8'));
  return { ...end, out, err };
}

const tail = (text) => text.trim().split('\n').slice(-3).join(' ').slice(-240);

function expect(result, code = 0) {
  if (result.error) throw new Error(result.error);
  if (result.code === code) return result.out;
  throw new Error(`exit code ${result.code}, not ${code}: ${tail(result.err || result.out)}`);
}

async function step(text, run) {
  try {
    if (blocked) throw new Error(blocked);
    await run();
    console.log(`PASS  ${text}`);
    return true;
  } catch (error) {
    failed = true;
    console.log(`FAIL  ${text}: ${error.message}`);
    return false;
  }
}

const portInUse = () =>
  new Promise((resolve) => {
    const socket = connect(Number(PORT), '127.0.0.1');
    const done = (used) => resolve((socket.destroy(), used));
    socket.setTimeout(3000, () => done(true));
    socket.on('connect', () => done(true)).on('error', () => done(false));
  });

async function startDaemon(engine) {
  if (!started && (await portInUse()))
    throw new Error(`port ${PORT} is in use: set AGENTAGE_DAEMON_PORT`);
  started = true;
  expect(await cli(['daemon', 'start'], 120, { ...ENV, AGENTAGE_AGENT_ENGINE: engine }));
}

function stopOwnDaemon() {
  if (!started) return;
  let pid;
  try {
    pid = JSON.parse(fs.readFileSync(join(CONFIG, 'daemon.json'), 'utf8')).pid;
  } catch {
    pid = undefined;
  }
  const options = { env: ENV, stdio: 'ignore', timeout: 30000 };
  if (spawnSync(...command(['daemon', 'stop']), options).status === 0 || !pid) return;
  try {
    process.kill(pid);
  } catch {
    console.error(`warning: daemon ${pid} on port ${PORT} not stopped`);
  }
}

function agentNames() {
  const dir = join('src', 'agents');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  return files
    .filter((file) => file.endsWith('.agent.md'))
    .map((file) => {
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(join(dir, file), 'utf8'));
      const name = /^name:\s*["']?([\w-]+)/m.exec(front?.[1] ?? '');
      return name ? name[1] : file.slice(0, -'.agent.md'.length);
    });
}

const hasRow = (out, first) => out.split('\n').some((line) => line.split(/\s+/)[0] === first);

// An older cli refuses the agents part at install, so the clear reason is looked up first.
async function needAgentCommand() {
  if (!(await cli(['agent', 'list'])).err.includes("unknown command 'agent'")) return;
  blocked = 'this cli has no agent command: update @agentage/cli';
  throw new Error(blocked);
}

async function install(refs) {
  if (!fs.existsSync('dist')) throw new Error('no dist folder: run npm run build');
  const result = await cli(['extension', 'install', '.'], 240);
  if (result.code !== 0 && refs.length) await needAgentCommand();
  expect(result);
}

async function extensionSteps(id, refs) {
  if (!(await step('the daemon starts', () => startDaemon('fake'))))
    blocked = 'the daemon did not start';
  const text = 'extension install . installs this extension in dev mode';
  if (!(await step(text, () => install(refs)))) blocked ||= 'the extension is not installed';
  await step(`extension list shows ${id}`, async () => {
    if (!hasRow(expect(await cli(['extension', 'list'])), id)) throw new Error(`no row ${id}`);
  });
}

async function listAgents(refs) {
  await needAgentCommand();
  const out = expect(await cli(['agent', 'list']));
  const missing = refs.filter((ref) => !hasRow(out, ref));
  if (missing.length) throw new Error(`not in the list: ${missing.join(', ')}`);
}

async function ask(ref, seconds, code, end) {
  const result = await cli(['agent', 'run', ref, 'ping', '--json'], seconds);
  const events = expect(result, code)
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const last = events.at(-1).type;
  if (events[0].type !== 'run.started') throw new Error('the first event is not run.started');
  if (last !== end) throw new Error(`the last event is ${last}, not ${end}`);
  return events[0].run;
}

async function readSteps(ref) {
  let run = '';
  const needRun = () => {
    if (!run) throw new Error('there is no completed run to read');
  };
  await step(`agent run ${ref} completes`, async () => {
    run = await ask(ref, 180, 0, 'run.completed');
  });
  await step('agent runs has this run', async () => {
    needRun();
    const { data } = JSON.parse(expect(await cli(['agent', 'runs', '--json'])));
    if (!data.some((row) => row.id === run)) throw new Error(`no run ${run} in the list`);
  });
  await step('agent show prints this run', async () => {
    needRun();
    if (!expect(await cli(['agent', 'show', run])).includes(run)) throw new Error(`no ${run}`);
  });
}

async function agentSteps(refs) {
  await step(`agent list shows ${refs.join(', ')}`, () => listAgents(refs));
  await readSteps(refs[0]);
  await step('after a daemon restart, an endless run stops at its limit', async () => {
    expect(await cli(['daemon', 'stop'], 30));
    await startDaemon('fake-loop');
    await ask(refs[0], 660, 1, 'run.expired');
  });
}

process.on('exit', () => {
  stopOwnDaemon();
  fs.rmSync(TMP, { recursive: true, force: true });
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    running?.kill('SIGKILL');
    process.exit(130);
  });

const { id } = JSON.parse(fs.readFileSync('package.json', 'utf8')).agentage;
const refs = agentNames().map((name) => `${id}/${name}`);
await extensionSteps(id, refs);
if (refs.length) await agentSteps(refs);
else console.log('SKIP  agents: this extension has no agent file');
process.exit(failed ? 1 : 0);
