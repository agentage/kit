import { z } from 'zod';

// hiddenTools holds full listed names, {id}_{tool}.
const ExtensionVisibilitySchema = z.object({
  inMcp: z.boolean(),
  hiddenTools: z.array(z.string()),
});

export type ExtensionVisibility = z.infer<typeof ExtensionVisibilitySchema>;

export interface Visibility {
  extensions: Record<string, ExtensionVisibility>;
}

// The one rule for listed and callable. The value comes from outside: any doubt hides.
export const isVisible = (
  visibility: Visibility | undefined,
  id: string,
  toolName: string
): boolean => {
  const extensions = visibility?.extensions ?? {};
  if (!Object.hasOwn(extensions, id)) return false;
  const row = ExtensionVisibilitySchema.safeParse(extensions[id]);
  return row.success && row.data.inMcp && !row.data.hiddenTools.includes(toolName);
};
