import { type createRevokedList, REVOKED_POLL_MS } from '@agentage/extension/internal';
import { type Exchange } from './auth-exchange.js';
import { type Credential } from './cloud-credentials.js';
import { jtiOf } from './cloud-swap.js';

export type RevokedList = Pick<ReturnType<typeof createRevokedList>, 'has' | 'refresh'>;

// Reads the list now and every 30 s. A failed read keeps the last list: the host serves on.
export const pollRevoked = (list: RevokedList, everyMs = REVOKED_POLL_MS) => {
  const timer = setInterval(() => void list.refresh(), everyMs).unref();
  void list.refresh();
  return () => clearInterval(timer);
};

// Before the store of tokens: a revoked credential gets no kept token. The unverified jti only refuses.
export const refusingRevoked = (
  exchange: Exchange,
  revoked: Pick<RevokedList, 'has'>
): Exchange => {
  const refused = (credential: Credential) => {
    if (!('authorization' in credential)) return false;
    const jti = jtiOf(credential.authorization.replace(/^Bearer /, ''));
    if (jti === undefined || !revoked.has(jti)) return false;
    exchange.forget(credential);
    return true;
  };
  const guarded = async (...call: Parameters<Exchange>) =>
    refused(call[0]) ? null : exchange(...call);
  const outcome: Exchange['outcome'] = async (...call) =>
    refused(call[0]) ? null : exchange.outcome(...call);
  return Object.assign(guarded, { outcome, forget: exchange.forget });
};
