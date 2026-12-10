import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLog, ownedTableSql } from '@agentage/extension/internal';
import { runOps } from './ops-commands.js';
import { createPgDatabases } from './pg-databases.js';
import { fileLogins } from './pg-logins.js';
import { PG_DATA_FILE, pgSecrets } from './test-support/pg-server.js';
import { livePg, pgFixture, type PgFixture } from './test-support/postgres.js';

const live = livePg(4);
let fx: PgFixture;
beforeAll(async () => {
  if (live) fx = await pgFixture(5);
});
// The temp folders of the file, removed at the end.
const made: string[] = [];
afterAll(async () => {
  await fx?.drop();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

// A data service as a command in its container sees it: the data folder, data.json with the postgres database
// of notes (with `sqlite`, a sqlite database only), the mounts of the service, and the service on the ops socket
// (here one that answers as the real one; with `busy`, it cannot close the handles).
const service = (
  more: { admin?: string | false; users?: string[]; sqlite?: boolean; busy?: boolean } = {}
) => {
  const root = mkdtempSync(join(tmpdir(), 'ops-pg-cmd-'));
  made.push(root);
  const data = join(root, 'data');
  for (const user of more.users ?? []) {
    const file = join(data, user, 'notes', 'sqlite', 'lite', 'db.sqlite');
    mkdirSync(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('create table t (v integer)');
    db.close();
  }
  const dataFile = join(root, 'data.json');
  const notes = more.sqlite
    ? { ...PG_DATA_FILE.services.notes, databases: { lite: {} } }
    : PG_DATA_FILE.services.notes;
  writeFileSync(dataFile, JSON.stringify({ ...PG_DATA_FILE, services: { notes } }));
  const path = join(root, 'ops.sock');
  const asked: string[] = [];
  const server = createServer((socket) => {
    socket.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();
      asked.push(line);
      socket.end(
        !line.startsWith('close')
          ? `released ${line.slice(8)}\n`
          : more.busy
            ? 'error the handles of the user are still in use\n'
            : `closed ${line.slice(6)}\n`
      );
    });
  });
  return {
    data,
    asked,
    env: (() => {
      // The secrets folder is a temp folder of the file: the afterAll removes it with the others.
      const secrets = pgSecrets(fx.ownerUrl, more.admin === false ? undefined : 'x');
      made.push(secrets);
      return {
        AGENTAGE_DATA_DIR: data,
        AGENTAGE_DATA_FILE: dataFile,
        AGENTAGE_DATA_SECRETS_DIR: secrets,
        AGENTAGE_DATA_OPS_SOCKET: path,
      };
    })(),
    listen: () => new Promise<void>((done) => server.listen(path, done)),
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
};
type Service = ReturnType<typeof service>;

// The command with stdout in an archive file; `count` is the index of the archive by call. The archive is
// written in one go from the bytes collected: nothing waits on a stream after the command ended.
const run = async (args: string[], s: Service) => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const archive = join(s.data, '..', `out-${s.asked.length}.tar`);
  const [out, err]: [Buffer[], Buffer[]] = [[], []];
  stdout.on('data', (c: Buffer) => void out.push(c));
  stderr.on('data', (c: Buffer) => void err.push(c));
  const code = await runOps(args, { env: s.env, stdout, stderr });
  writeFileSync(archive, Buffer.concat(out));
  return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString(), archive };
};
const unpack = (archive: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-pg-unpack-'));
  made.push(dir);
  execFileSync('tar', ['-x', '-f', archive, '-C', dir]);
  return dir;
};
const rows = async () =>
  (await fx.sql('select owner, body from notes order by id')) as { owner: string; body: string }[];
const users = ['user-a', 'user-b'];

beforeAll(async () => {
  if (!live) return;
  const secrets = pgSecrets(fx.ownerUrl, 'x');
  made.push(secrets);
  const postgres = createPgDatabases({
    logins: fileLogins(secrets),
    log: createLog({ extension: 'data', part: 'test', version: '0.0.0' }),
  });
  const put = (body: string) => ({
    op: 'run' as const,
    sql: 'insert into notes (body) values ($1)',
    params: [body],
  });
  await postgres.call({ service: 'notes', database: 'pg' }, 'user-a', 'write', put('a1'));
  await postgres.call({ service: 'notes', database: 'pg' }, 'user-a', 'write', put('a2'));
  await postgres.call({ service: 'notes', database: 'pg' }, 'user-b', 'write', put('b1'));
  await postgres.end();
});

describe.runIf(live)('export-user and delete-user with the postgres rows of the user', () => {
  it('delete-user --yes: the rows go first, then the files, and the user is released', async () => {
    const s = service({ users });
    await s.listen();
    const got = await run(['delete-user', 'user-a', '--yes'], s);
    await s.close();
    expect([got.code, got.err]).toEqual([
      0,
      expect.stringMatching(
        /^postgres removed notes\/pg\/notes: 2 rows\n(?:removed .*\n)*removed user-a \d+ bytes in all\n$/
      ),
    ]);
    expect(existsSync(join(s.data, 'user-a'))).toBe(false);
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    // One close: it comes right before the rows and the folder.
    expect(s.asked).toEqual(['close user-a', 'release user-a']);
  });

  it('delete-user --files-only keeps the rows of postgres and says so', async () => {
    const s = service({ users });
    await s.listen();
    const got = await run(['delete-user', 'user-b', '--yes', '--files-only'], s);
    await s.close();
    expect([got.code, got.err]).toEqual([
      0,
      expect.stringContaining('postgres: the rows of this user are kept (--files-only)'),
    ]);
    expect(existsSync(join(s.data, 'user-b'))).toBe(false);
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
  });

  it('export-user: the tar holds the files and the rows as JSON lines, a file by table', async () => {
    const s = service({ users });
    const got = await run(['export-user', 'user-b'], s);
    expect([got.code, got.err]).toEqual([0, 'postgres notes/pg/notes: 1 rows\n']);
    const dir = unpack(got.archive);
    expect(existsSync(join(dir, 'user-b', 'notes', 'sqlite', 'lite', 'db.sqlite'))).toBe(true);
    const lines = readFileSync(
      join(dir, 'user-b', 'notes', 'postgres', 'pg', 'notes.jsonl'),
      'utf8'
    );
    expect(lines).toMatch(/^\{"id":\d+,"body":"b1","owner":"user-b"\}\n$/);
  });

  it('when the rows cannot be removed the files stay too, and the user is released', async () => {
    const s = service({ users, admin: false });
    await s.listen();
    const got = await run(['delete-user', 'user-b', '--yes'], s);
    await s.close();
    expect([got.code, got.err.includes('the admin login of this service cannot be read')]).toEqual([
      1,
      true,
    ]);
    expect(existsSync(join(s.data, 'user-b'))).toBe(true);
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    // The rows failed after the close: the release goes out, and the files stay.
    expect(s.asked).toEqual(['close user-b', 'release user-b']);
  });

  it('a stop on a later table keeps the lines of the tables before', async () => {
    // The table stop sorts after notes and refuses the rows of user-x: the line of notes stays on stderr.
    await fx.sql('create table stop (body text)');
    await fx.sql(ownedTableSql('stop', `${fx.owner}__x`));
    await fx.sql('revoke all on public.stop from public');
    await fx.sql(
      `grant select, insert, update, delete on public.stop to ${fx.app}, ${fx.owner}__x`
    );
    await fx.sql(`create function stop_x() returns trigger as $t$ begin
      if old.owner = 'user-x' then raise exception 'no delete of user-x in stop'; end if;
      return old; end $t$ language plpgsql`);
    await fx.sql(`alter function stop_x() owner to ${fx.owner}`);
    await fx.sql(
      'create trigger stop_x before delete on stop for each row execute function stop_x()'
    );
    await fx.sql("insert into notes (owner, body) values ('user-x', 'x1')");
    await fx.sql("insert into stop (owner, body) values ('user-x', 'x2')");
    const s = service();
    await s.listen();
    const got = await run(['delete-user', 'user-x', '--yes'], s);
    await s.close();
    await fx.sql('drop table stop');
    await fx.sql('drop function stop_x');
    expect(got.code).toBe(1);
    expect(got.err).toContain('postgres removed notes/pg/notes: 1 rows');
    expect(got.err).toContain('no delete of user-x in stop');
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    expect(s.asked).toEqual(['close user-x', 'release user-x']);
  });

  it('when the service could not close the handles, the rows of postgres stay too', async () => {
    const s = service({ users, busy: true });
    await s.listen();
    const got = await run(['delete-user', 'user-b', '--yes'], s);
    await s.close();
    expect([got.code, got.err.includes('did not close the handles of user-b')]).toEqual([1, true]);
    expect(existsSync(join(s.data, 'user-b'))).toBe(true);
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b1' }]);
    expect(s.asked).toEqual(['close user-b', 'release user-b']);
  });

  it('a user with rows and no folder: the rows go, and the command says that there are no files', async () => {
    const s = service();
    await s.listen();
    const got = await run(['delete-user', 'user-b', '--yes'], s);
    await s.close();
    expect([got.code, got.err]).toEqual([
      0,
      'postgres removed notes/pg/notes: 1 rows\nno files of user-b\n',
    ]);
    expect(await rows()).toEqual([]);
    expect(s.asked).toEqual(['close user-b', 'release user-b']);
  });

  it('a user with rows and no folder and --files-only: the rows are kept, and the command says so', async () => {
    await fx.sql('insert into notes (owner, body) values ($1, $2)', ['user-b', 'b2']);
    const s = service();
    await s.listen();
    const got = await run(['delete-user', 'user-b', '--yes', '--files-only'], s);
    await s.close();
    expect([got.code, got.err]).toEqual([
      0,
      'no files of user-b\npostgres: the rows of this user are kept (--files-only)\n',
    ]);
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b2' }]);
    expect(s.asked).toEqual(['close user-b', 'release user-b']);
  });

  it('a user with rows and no folder: export-user writes the rows and says that there are no files', async () => {
    const s = service();
    const got = await run(['export-user', 'user-b'], s);
    expect([got.code, got.err]).toEqual([
      0,
      'postgres notes/pg/notes: 1 rows\nno files of user user-b\n',
    ]);
    expect(
      readFileSync(
        join(unpack(got.archive), 'user-b', 'notes', 'postgres', 'pg', 'notes.jsonl'),
        'utf8'
      )
    ).toMatch(/^\{"id":\d+,"body":"b2","owner":"user-b"\}\n$/);
  });

  it('when the rows cannot be read, export-user stops with no archive', async () => {
    const s = service({ admin: false });
    const got = await run(['export-user', 'user-b'], s);
    expect([got.code, got.out]).toEqual([1, '']);
    expect(got.err).toContain('the admin login of this service cannot be read');
    expect(await rows()).toEqual([{ owner: 'user-b', body: 'b2' }]);
  });

  it('with no postgres database in data.json the commands say nothing of postgres, and they reach no database', async () => {
    // A row of user-a is back, and no admin password is mounted: the delete runs without --files-only
    // (the rows are not covered here), reaches no database, and the two rows stay.
    await fx.sql('insert into notes (owner, body) values ($1, $2)', ['user-a', 'again']);
    const s = service({ users, sqlite: true, admin: false });
    await s.listen();
    const deleted = await run(['delete-user', 'user-a', '--yes'], s);
    await s.close();
    expect([deleted.code, deleted.err]).toEqual([
      0,
      expect.stringMatching(
        /^removed user-a\/notes\/sqlite\/lite \d+ bytes\nremoved user-a \d+ bytes in all\n$/
      ),
    ]);
    expect(existsSync(join(s.data, 'user-a'))).toBe(false);
    expect(s.asked).toEqual(['close user-a', 'release user-a']);
    expect(await rows()).toEqual([
      { owner: 'user-b', body: 'b2' },
      { owner: 'user-a', body: 'again' },
    ]);
    const exported = await run(['export-user', 'user-b'], s);
    expect([exported.code, exported.err]).toEqual([0, '']);
    expect(
      existsSync(join(unpack(exported.archive), 'user-b', 'notes', 'sqlite', 'lite', 'db.sqlite'))
    ).toBe(true);
  });
});
