import { type RequestHandler } from 'express';
import { type CloudDiscovery } from './cloud-discovery.js';
import { apiHeaders, unavailableIf } from './cloud-parts.js';
import { forwardTo } from './cloud-proxy.js';
import { type CloudSession } from './cloud-session.js';
import { partRoute } from './route-of.js';

// An id has no "_": /agent/_runs, the list over every extension, is not a path of one service.
const PATH = /^\/agent\/([a-z][a-z0-9-]*)(?:\/.*)?$/;

// /agent/{id} and below go to the api part of id as sent, with the credential rules of /api/{id}.
export const agentRoutes =
  (discovery: CloudDiscovery, session: CloudSession): RequestHandler =>
  async (req, res, next) => {
    const id = PATH.exec(req.path)?.[1];
    const combined = discovery.current();
    if (id === undefined || !combined.document.extensions.some((e) => e.id === id)) return next();
    res.locals['route'] = `/agent/${id}/*`;
    const route = partRoute(combined.routes, id, 'api', 'public');
    if (!route) unavailableIf(combined, id, 'api');
    if (!route) return next();
    const headers = await apiHeaders(session, req, id);
    forwardTo(req, res, next, { id, prefix: `/agent/${id}`, upstream: route.upstream, headers });
  };
