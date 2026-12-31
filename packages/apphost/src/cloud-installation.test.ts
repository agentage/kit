import { checkInstallation } from './cloud-rules.js';
import { describe, expect, it } from 'vitest';
import { CloudInstallationSchema } from './cloud-installation.js';

const ROW = { id: 'a', version: '1.0.0', settings: { market: '{core}/api' } };
const BASE = { host: 'h', program: { version: '1.0.0' }, extensions: [ROW] };

describe('the installation core key', () => {
  it('is optional: rows with and without it pass', () => {
    expect(CloudInstallationSchema.safeParse(BASE).success).toBe(true);
    expect(CloudInstallationSchema.safeParse({ ...BASE, core: 'https://core.b.io' }).success).toBe(
      true
    );
  });

  it('keeps a {core} setting value as written', () => {
    expect(CloudInstallationSchema.parse(BASE).extensions[0]?.settings).toEqual({
      market: '{core}/api',
    });
  });
});

describe('the remotes key', () => {
  const remote = (value: unknown) => CloudInstallationSchema.safeParse({ ...BASE, remotes: value });

  it.each(['{core}', '{catalog}', '{a-1}', `{${'a'.repeat(63)}}`])(
    'takes the origin %s',
    (origin) => expect(remote([{ id: 'platform', origin }]).success).toBe(true)
  );

  const ADDRESSES = 'https://core.b.io https://{core} {core}/x {core}:8443 {core}.evil.io';
  const NAMES = 'core {evil.io} {evil.io/} {a@b} {127.0.0.1} {Core} {-a} {xn--a} {}';
  const LONG = `{${'a'.repeat(64)}}`;
  it.each([...ADDRESSES.split(' '), ...NAMES.split(' '), '{core}\n', LONG, '', null])(
    'refuses the origin %j',
    (origin) => {
      const { error } = remote([{ id: 'platform', origin }]);
      expect(error?.issues.map(({ path }) => path)).toEqual([['remotes', 0, 'origin']]);
    }
  );

  it('refuses another key and a bad id', () => {
    expect(remote([{ id: 'platform', origin: '{core}', version: '1.0.0' }]).success).toBe(false);
    expect(remote([{ id: 'Platform', origin: '{core}' }]).success).toBe(false);
  });
});

describe('the shell.preferences key', () => {
  const refusalsOf = (preferences: unknown) => {
    const rows = [
      { ...ROW, expose: { api: 'public' } },
      { ...ROW, id: 'inner', expose: { api: 'internal' } },
    ];
    const shell = { package: '@agentage/shell-dashboard', preferences };
    const remotes = [{ id: 'far', origin: '{core}' }];
    return checkInstallation({ ...BASE, extensions: rows, remotes, shell }).refusals;
  };

  it.each([undefined, '/api/a/preferences', '/api/far/preferences', '/api/far/v1/user_prefs'])(
    'takes %s',
    (path) => expect(refusalsOf(path)).toEqual([])
  );

  it.each([
    'https://a.test/api/a/x',
    '//a.test/api/a/x',
    'api/a/x',
    '/shell/a/x',
    '/api/a',
    '/api/a/',
    '/api/a/x/',
    '/api/a/../x',
    '/api/a/%2e%2e/x',
    '/api/a/x?limit=1',
    '/api/a/x#y',
    '/api/a/x\n',
    '/api/A/x',
    `/api/a/${'x'.repeat(128)}`,
    '',
    null,
    7,
  ])('refuses %j', (path) => {
    expect(refusalsOf(path)).toEqual([expect.stringMatching(/^installation\.json shell\.pref/)]);
  });

  it.each(['none', 'inner'])('refuses the id %s: no remote and no public api', (id) => {
    expect(refusalsOf(`/api/${id}/x`)).toEqual([
      `installation.json shell.preferences: ${id} is no remote and no row with a public api`,
    ]);
  });
});

describe('the shell.hosts key', () => {
  const refusalsOf = (hosts: unknown) =>
    checkInstallation({ ...BASE, shell: { package: '@agentage/shell-dashboard', hosts } }).refusals;
  const NINE = ['h', ...Array.from({ length: 8 }, (_, i) => `a${i}`)];

  it.each([[undefined], [['h', 'other']], [['other', 'h', 'a-1']], [NINE.slice(0, 8)]])(
    'takes %j',
    (hosts) => expect(refusalsOf(hosts)).toEqual([])
  );

  it.each([
    [[]],
    [['h']],
    [NINE],
    [['h', 'Other']],
    [['h', 'other.test']],
    [['h', 'evil/']],
    [['h', 'x'.repeat(64)]],
    [['h', 7]],
    [7],
    [null],
  ])('refuses %j', (hosts) => {
    expect(refusalsOf(hosts)).toEqual([expect.stringMatching(/^installation\.json shell\.hosts/)]);
  });

  it('refuses a duplicate and a list without this host', () => {
    expect(refusalsOf(['h', 'other', 'h'])).toEqual([
      'installation.json shell.hosts: lists a host twice',
    ]);
    expect(refusalsOf(['a', 'b'])).toEqual([
      'installation.json shell.hosts: h, the name of this host, is missing',
    ]);
  });
});

describe('the shell.providers key', () => {
  const refusalsOf = (providers: unknown) =>
    checkInstallation({ ...BASE, shell: { package: '@agentage/shell-dashboard', providers } })
      .refusals;

  it.each([[undefined], [['google']], [['microsoft', 'github', 'google']]])('takes %j', (ids) =>
    expect(refusalsOf(ids)).toEqual([])
  );

  it.each([[[]], [['gitlab']], [['GitHub']], [['github', 7]], [7], [null]])('refuses %j', (ids) =>
    expect(refusalsOf(ids)).toEqual([expect.stringMatching(/^installation\.json shell\.providers/)])
  );

  it('refuses a duplicate', () => {
    expect(refusalsOf(['github', 'github'])).toEqual([
      'installation.json shell.providers: lists a provider twice',
    ]);
  });
});

describe('the gateway key', () => {
  const refusalsOf = (gateway: unknown) =>
    checkInstallation({ ...BASE, remotes: [{ id: 'far', origin: '{core}' }], gateway }).refusals;

  it.each([
    ['a row and a remote', { enabled: true, sources: ['a', 'far'], view: 'a' }, []],
    ['off', { enabled: false, sources: ['a'] }, []],
    ['no source', { enabled: true, sources: [] }, [/gateway\.sources/]],
    ['an unknown key', { enabled: true, sources: ['a'], more: 1 }, [/gateway/]],
    [
      'an unknown id',
      { enabled: true, sources: ['b'] },
      [/sources\[0\]: b is no row and no remote/],
    ],
    [
      'a view that is a remote',
      { enabled: true, sources: ['a'], view: 'far' },
      [/gateway\.view: far is no row of this host/],
    ],
    ['an id twice', { enabled: true, sources: ['a', 'a'] }, [/sources\[1\]: a is listed twice/]],
  ])('%s', (_name, value, expected: RegExp[]) => {
    const refusals = refusalsOf(value);
    expect(refusals).toHaveLength(expected.length);
    expected.forEach((pattern, i) => expect(refusals[i]).toMatch(pattern));
  });
});
