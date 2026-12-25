import { expect, it } from 'vitest';
import { copilotSpec } from '../test-support/copilot-run.js';
import { createCopilotEngine } from './copilot-engine.js';
import { failureText, secretsOf, thrownFailure } from './copilot-failure.js';
import { type CopilotEvent } from './copilot-sdk.types.js';

const NEXT = 'Check the sign-in with `gh auth status`, or wait and try again';
// As the runtime gives it for an account that it cannot resolve.
const NO_ACCOUNT = {
  ...{ errorType: 'authentication', errorCode: 'no_account', remediation: 'sign_in' },
  message: 'This session is not signed in.',
};

const failedRun = async (sent: { event?: object; thrown?: unknown }, over = {}, env = {}) => {
  let tell = (_event: CopilotEvent): void => undefined;
  const session = {
    rpc: { history: { importConversation: async () => undefined } },
    on: (listener: typeof tell) => ((tell = listener), () => undefined),
    sendAndWait: async () => {
      if (sent.event) tell({ type: 'session.error', timestamp: '', data: { ...sent.event } });
      if (sent.thrown) throw sent.thrown;
    },
  };
  const CopilotClient = class {
    createSession = async () => session;
    stop = async () => undefined;
    forceStop = async () => undefined;
  };
  const load = async () => ({ CopilotClient, RuntimeConnection: { forSpawnedStdio: () => 0 } });
  const engine = createCopilotEngine({ load, env });
  return (await engine.start(copilotSpec(over), () => undefined)).done;
};

it.each([
  ['an event', { event: NO_ACCOUNT }, 'model'],
  [
    'a thrown error',
    { thrown: Object.assign(new Error(NO_ACCOUNT.message), { data: NO_ACCOUNT }) },
  ],
])(
  'a refused sign-in says its codes and a next step: %s',
  async (_from, sent, error = 'engine') => {
    const { message, ...result } = await failedRun(sent);
    expect(result).toMatchObject({ status: 'failed', error });
    expect(message).toContain(`${NO_ACCOUNT.message} (authentication, no_account) ${NEXT}`);
  }
);

it('the HTTP status is in the message; another provider or failure has no sign-in step', async () => {
  const refused = { message: 'No.', statusCode: 401, errorType: 'authentication' };
  const model = { provider: 'local', name: 'm', baseUrl: 'http://127.0.0.1:1/v1' };
  const other = { message: 'Slow.', statusCode: 429, errorType: 'rate_limit' };
  expect((await failedRun({ event: refused })).message).toContain(
    `No. (HTTP 401, authentication) ${NEXT}`
  );
  expect((await failedRun({ event: refused }, { model })).message).toBe(
    'No. (HTTP 401, authentication)'
  );
  expect((await failedRun({ event: other })).message).toBe('Slow. (HTTP 429, rate_limit)');
});

it('no token and no header value gets into a message', async () => {
  const tools = { ...copilotSpec().tools, headers: { authorization: 'Bearer host-secret' } };
  const message = 'x host-secret env-secret ghp_0123456789abcdef github_pat_11AB Bearer abcdef0123';
  const event = { message, errorCode: 'gho_0123456789abcdef', providerCallId: 'header-1' };
  const result = await failedRun({ event }, { tools }, { GH_TOKEN: 'env-secret' });
  expect(result.message).toBe('x *** *** *** *** *** (***)');
});

it('a value that is no code stays out; a thrown value of any shape has a text', () => {
  const facts = { errorCode: 'two words', statusCode: 'x', stack: 'at y' };
  const at = { signIn: true, secrets: secretsOf(copilotSpec(), {}) };
  expect(failureText({ text: 'cut', facts }, at)).toBe('cut');
  expect(failureText(thrownFailure(undefined), at)).toBe('undefined');
  const refused = Object.assign(new Error('spawn'), { code: 'EACCES' });
  expect(failureText(thrownFailure(refused), at)).toBe('Error: spawn (EACCES)');
});

it('an error with no text still names a cause, with its codes', () => {
  const said = failureText({ text: '', facts: { statusCode: 500 } }, { signIn: true, secrets: [] });
  expect(said).toBe('the SDK sent a session error with no message (HTTP 500)');
});
