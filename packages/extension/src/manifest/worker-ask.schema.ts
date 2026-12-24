import { z } from 'zod';
import { PackagePathSchema } from './primitives.schema.js';

// The bounds of the fixed-size work folder of an own worker service, in MiB.
export const WORK_SIZE_MB = { min: 64, max: 8192 } as const;
export const EGRESS_MAX = 16;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// A host name only: no scheme, path, port, wildcard or IP literal; the last label is not numeric.
export const isEgressHost = (host: string): boolean => {
  const labels = host.split('.');
  return (
    host.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => LABEL.test(label)) &&
    !/^[0-9]+$/.test(labels.at(-1) ?? '')
  );
};

const EgressHostSchema = z.string().refine(isEgressHost, {
  error:
    'a host name only, lower case, two labels or more (api.example.com): no scheme, path, port, * or IP',
});

// The worker part may ask for its own service; the host config grants it, the estate enforces it.
export const WorkerPartSchema = z
  .strictObject({
    entry: PackagePathSchema.optional().describe('Entry file, when not `./dist/worker/index.js`.'),
    own: z.boolean().optional().meta({
      description: 'Asks for the worker as its own service. The host config grants it.',
      default: false,
    }),
    work: z
      .strictObject({
        sizeMb: z
          .int()
          .min(WORK_SIZE_MB.min)
          .max(WORK_SIZE_MB.max)
          .describe('The size of the folder in MiB.'),
      })
      .optional()
      .describe('Asks for a fixed-size work folder (`ctx.work`). Needs `own: true`.'),
    egress: z
      .array(EgressHostSchema)
      .max(EGRESS_MAX)
      .optional()
      .describe(
        'Host names the worker may reach through the egress proxy. Needs `own: true`. Lower case, two labels or more, unique; the last label is not all digits. No scheme, path, port, `*` or IP address.'
      ),
  })
  .superRefine((part, ctx) => {
    const issue = (message: string, path: string[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    for (const key of ['work', 'egress'] as const)
      if (part[key] !== undefined && part.own !== true)
        issue(`worker ${key} needs own: true (the worker as its own service)`, [key]);
    if (part.egress && new Set(part.egress).size !== part.egress.length)
      issue('worker egress hosts must be unique', ['egress']);
  });

export type WorkerPart = z.infer<typeof WorkerPartSchema>;

// What the worker asks for, normalized: undefined unless own is true.
export interface WorkerAsk {
  own: true;
  work?: { sizeMb: number };
  egress: string[];
}
