import { type ActorAccess, type ActorClient, type Minted } from './actor-client.js';

// A held token is renewed when 120 s or less remain, the margin the router keeps for exchange tokens.
export const RENEW_MS = 120_000;

export interface ActorTokens {
  // The token of (user, access, run): held, or minted once for all the callers that wait for it.
  token(user: string, access: ActorAccess, run: string): Promise<string>;
}

interface Entry {
  at: Promise<Minted>;
  minted?: Minted;
}

export const actorTokens = (
  client: Pick<ActorClient, 'mint'>,
  now: () => number = Date.now
): ActorTokens => {
  const held = new Map<string, Entry>();
  // A short token (auth may give less) is renewed at half its life, so it is still used.
  const fresh = (m: Minted | undefined) =>
    m !== undefined && m.expiresAt - now() > Math.min(RENEW_MS, m.lifeMs / 2);
  // An ended token is no use to anyone: it goes before each new mint.
  const prune = () => {
    for (const [key, e] of held) if (e.minted && e.minted.expiresAt <= now()) held.delete(key);
  };
  // A failed or refused mint leaves no entry: the next call asks auth again.
  const start = (key: string, user: string, access: ActorAccess, run: string): Entry => {
    prune();
    const entry: Entry = { at: client.mint(user, access, run) };
    entry.at.then(
      (m) => void (entry.minted = m),
      () => held.get(key) === entry && held.delete(key)
    );
    held.set(key, entry);
    return entry;
  };
  const keyOf = (user: string, access: ActorAccess, run: string) => `${user}\0${access}\0${run}`;
  return {
    token: async (user, access, run) => {
      // A write token also reads (the data service ranks write above read).
      const write = held.get(keyOf(user, 'write', run));
      if (access === 'read' && fresh(write?.minted)) return write!.minted!.token;
      const key = keyOf(user, access, run);
      const found = held.get(key);
      // In flight: wait for it, also when auth gives less life than the margin (no mint loop).
      const entry =
        found && (!found.minted || fresh(found.minted)) ? found : start(key, user, access, run);
      return (await entry.at).token;
    },
  };
};
