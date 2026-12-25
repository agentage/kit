import { type Request, type RequestHandler } from 'express';
import { fail } from '@agentage/extension/internal';

// What useAppHost().api sends: the app that made the call.
const APP_HEADER = 'x-agentage-app';

// K10: an app calls only its own extension; a raw fetch with no header is not stopped (stated limit).
export const appOf = (req: Request): string | undefined => req.get(APP_HEADER);

export const ownAppOnly: RequestHandler = (req, _res, next) => {
  const from = appOf(req);
  const id = String(req.params['id']);
  if (from !== undefined && from !== id)
    throw fail('FORBIDDEN', `the app ${from} may not call the extension ${id}`);
  next();
};
