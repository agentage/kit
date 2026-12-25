import { z } from 'zod';

// What the local daemon writes in daemon.json and answers on /health and /host/extensions.
// Objects take unknown keys, so a client also reads a newer daemon.
export const DAEMON_PROTOCOL = 1;
export const DAEMON_SERVICE = 'agentage-daemon';

const PidSchema = z.int().min(1);

export const DaemonFileSchema = z.object({
  pid: PidSchema,
  port: z.int().min(1).max(65_535),
  version: z.string(),
  // Any number: a client restarts a daemon of another protocol.
  protocol: z.int(),
  startedBy: z.string(),
  // The bearer of /host/*; a daemon before kit 0.15 writes none.
  hostToken: z.string().optional(),
});

// partial: sealed, with the child process grant of a git store.
export const DaemonSealSchema = z.enum(['on', 'off', 'partial']);

export const DaemonStateSchema = z.enum(['starting', 'running', 'failed', 'disabled']);

// The answer of an install or a change on /host/extensions.
export const DaemonExtensionSchema = z.object({
  id: z.string(),
  // Empty while no version of the row is installed.
  version: z.string(),
  state: DaemonStateSchema,
  pid: z.int().optional(),
  error: z.string().optional(),
});

// One row of GET /host/extensions; source is a folder, or `market`.
export const DaemonExtensionRowSchema = DaemonExtensionSchema.extend({
  source: z.string(),
  enabled: z.boolean(),
});

// The answer of POST /host/extensions/{id}/reload; part `app` reloads the app files only.
export const DaemonReloadSchema = DaemonExtensionSchema.omit({ error: true }).extend({
  reloaded: z.boolean(),
  refused: z.string().optional(),
  part: z.literal('app').optional(),
});

// One row of /health; a daemon before kit 0.15 sends no parts, seal or restarts.
const HealthRowSchema = DaemonExtensionSchema.extend({
  parts: z.array(z.string()).optional(),
  seal: DaemonSealSchema.optional(),
  restarts: z.int().min(0).optional(),
});

const PendingSchema = z.object({
  op: z.enum(['install', 'update', 'remove', 'reload']),
  id: z.string().optional(),
  source: z.string().optional(),
  since: z.iso.datetime(),
  timedOut: z.literal(true).optional(),
});

export const DaemonHealthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.literal(DAEMON_SERVICE),
  pid: PidSchema,
  version: z.string(),
  protocol: z.int(),
  extensions: z.array(HealthRowSchema),
  pending: z.array(PendingSchema).optional(),
  clockRate: z.number().optional(),
  unsynced: z.array(z.string()).optional(),
  installation: z.enum(['unreadable', 'invalid']).optional(),
  installationError: z.string().optional(),
  // Only when the Node of the daemon is below the floor of the seal.
  seal: z.literal('off').optional(),
  sealError: z.string().optional(),
});

export type DaemonFile = z.infer<typeof DaemonFileSchema>;
export type DaemonSeal = z.infer<typeof DaemonSealSchema>;
export type DaemonState = z.infer<typeof DaemonStateSchema>;
export type DaemonExtension = z.infer<typeof DaemonExtensionSchema>;
export type DaemonExtensionRow = z.infer<typeof DaemonExtensionRowSchema>;
export type DaemonReload = z.infer<typeof DaemonReloadSchema>;
export type DaemonHealth = z.infer<typeof DaemonHealthSchema>;
