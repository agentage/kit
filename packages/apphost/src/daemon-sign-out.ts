import { type RequestHandler } from 'express';
import { fail } from '@agentage/extension/internal';
import { syncCliUser } from './cli-user-watch.js';
import { type Entries } from './entries.js';
import { type ShellEvents } from './shell-events.js';
import { type SupervisorDeps } from './supervisor.js';

export const DAEMON_SIGN_OUT = '/shell/sign-out';

// POST /shell/sign-out: run the caller's sign-out, then read auth.json now, not at the next poll.
export const daemonSignOut =
  (
    signOut: () => Promise<void>,
    deps: SupervisorDeps,
    entries: Entries,
    events: ShellEvents
  ): RequestHandler =>
  async (req, res) => {
    // Stricter than localOnly: no Origin is refused, so a local script cannot do it by accident.
    if (req.get('origin') !== `http://${req.get('host')}`)
      throw fail('FORBIDDEN', 'not a page of this daemon');
    await signOut();
    await deps.queue(() => syncCliUser(deps, entries, events));
    if (deps.user.sub !== undefined) throw fail('INTERNAL', 'the user is still signed in');
    res.set('Cache-Control', 'no-store').status(200).json({ success: true });
  };
